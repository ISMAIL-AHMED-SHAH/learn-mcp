#!/usr/bin/env bash
# Checks the rules of ARCHITECTURE.md that a text search can check. CI runs it on every push.
#   bash scripts/check-architecture.sh        (on Windows: in Git Bash)
#
# What it CANNOT catch:
#   - a name put together from pieces, or a function passed on under another name (const f = forTenant; f(...))
#   - what a query does: SQL that forgets the company passes here. Row-level security and test/tenancy catch that
#   - a rule broken inside a file that is allowed to do the thing
#   - what a dependency does
#   - it reads line by line, so a pattern that is split over two lines is missed
# So it is one guard of several, and a green check does not prove that the server is safe.
set -uo pipefail
cd "$(dirname "$0")/.." || exit 2

failed=0
rules=0
stop() { echo "CHECK BROKEN: $*" >&2; exit 2; }

# A missing folder must not look like a clean one.
for folder in src widgets scripts test; do [ -d "$folder" ] || stop "the folder $folder is missing"; done
for file in src/db.ts src/tenant.ts src/router.ts src/gate.ts src/auth.ts src/confirm.ts src/stripe.ts src/stripe-webhook.ts; do [ -f "$file" ] || stop "$file is missing: was it renamed? Then change the rules in ARCHITECTURE.md first"; done

# rule <number and name> <pattern> <where> <files that may do it, as a pattern> [seen]
# "seen" means: the pattern must be found in an allowed file. If the code changes so that the pattern no longer
# matches anything, the search would pass for ever, so then the check is broken and says so.
rule() {
  local name=$1 pattern=$2 where=$3 allowed=$4 must=${5:-}
  local found status
  rules=$((rules + 1))
  # shellcheck disable=SC2086  # $where is a list of folders
  found=$(grep -rnE --include='*.ts' --include='*.tsx' -- "$pattern" $where)
  status=$?
  [ "$status" -le 1 ] || stop "the search for rule $name failed"
  # Lines that are only a comment are not code.
  found=$(printf '%s\n' "$found" | grep -vE '^[^:]+:[0-9]+:[[:space:]]*(//|\*)' | sed '/^$/d')
  if [ "$must" = seen ] && ! printf '%s\n' "$found" | grep -qE "^($allowed):"; then
    stop "rule $name matches nothing in the files that should do it. The pattern is out of date"
  fi
  found=$(printf '%s\n' "$found" | grep -vE "^($allowed):" | sed '/^$/d')
  if [ -n "$found" ]; then
    failed=1
    echo "FAIL  rule $name"
    printf '%s\n' "$found" | sed 's/^/        /'
  else
    echo "ok    rule $name"
  fi
}

NOBODY='//'
OWNER_ONLY='src/seed\.ts|src/company-life\.ts' # run by the owner's scripts and by tests, never by the Worker (rule 3)

rule "1  only src/db.ts imports a database driver" \
  "(from|import|require)[[:space:](]*[\"'](pg|postgres|@neondatabase/[a-z-]+|drizzle-orm[^\"']*)[\"']" "src widgets" 'src/db\.ts' seen
rule "2  only src/db.ts opens a transaction or sets the company" \
  "app\.tenant_id|query\([\"'\`](begin|commit|rollback)" "src" "src/db\.ts|$OWNER_ONLY" seen
rule "3  the Worker never imports the owner's helpers" \
  "from [\"']\./(seed|company-life)[\"'.]" "src" "$NOBODY"
rule "4  only src/router.ts calls forTenant, and only src/tenant.ts asks the router" \
  "import .*\bforTenant\b|from [\"']\./router[\"']" "src" 'src/router\.ts|src/tenant\.ts' seen
rule "5a only src/tenant.ts builds names that start with a company" \
  "[\"'\`]org:" "src" 'src/tenant\.ts' seen
rule "5b only src/tenant.ts gets a Durable Object by name" \
  "\.(getByName|idFromName|idFromString)\(" "src" 'src/tenant\.ts' seen
rule "6  no schema asks for a company or a user" \
  "\b(org|user|tenant|company)(Id|_id)[\"']?:[[:space:]]*z\." "src" 'src/index\.ts' seen
rule "7a only src/auth.ts reads BETTER_AUTH_SECRET" \
  "BETTER_AUTH_SECRET" "src" 'src/auth\.ts' seen
rule "7b only src/confirm.ts reads CONFIRM_SECRET" \
  "CONFIRM_SECRET" "src" 'src/confirm\.ts' seen
rule "7c only src/db.ts reads a connection string" \
  "\.connectionString|env\.(DEV_DATABASE_URL|HYPERDRIVE)" "src" 'src/db\.ts' seen
rule "8  screens take only types from the server, and only from src/shapes.ts" \
  "^import ([^t]|t[^y]).*/src/|from [\"'][./]+/src/([^s]|s[^h]|sh[^a])" "widgets" "$NOBODY"
rule "9  the server imports nothing from tests, scripts, evals or the screens' source" \
  "from [\"']\.\./(test|scripts|evals|verification|widgets)/.*[a-z][\"']" "src" "src/screens\.ts"
rule "10 only src/gate.ts takes the place of registerTool" \
  "\.registerTool[[:space:]]*=|registerTool\.bind" "src" 'src/gate\.ts' seen

rule "11 no screen writes raw HTML" \
  "dangerouslySetInnerHTML|innerHTML|outerHTML|insertAdjacentHTML|document\.write|DOMParser|createContextualFragment" "widgets" "$NOBODY"
rule "12a only src/stripe.ts imports Stripe or names its address" \
  "(from|import|require)[[:space:](]*[\"']stripe[\"'/]|api\.stripe\.com" "src widgets" 'src/stripe\.ts' seen
rule "12b only src/stripe.ts reads Stripe's secrets" \
  "STRIPE_(SECRET_KEY|WEBHOOK_SECRET)" "src" 'src/stripe\.ts' seen
rule "13 only src/stripe-webhook.ts changes a plan" \
  "(insert into|update|delete from|merge into)[[:space:]]+(public\.)?company_plans" "src" 'src/stripe-webhook\.ts' seen

[ "$rules" -eq 17 ] || stop "expected 17 checks, ran $rules"
if [ "$failed" -ne 0 ]; then
  echo
  echo "The architecture check failed. ARCHITECTURE.md says why each rule exists. Change the code, or change the rule in a commit of its own."
  exit 1
fi
echo "All $rules checks passed."
