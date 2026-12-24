# Step 04: Auth with Better Auth and D1

Live MCP server: https://learn-mcp-step-04.smile-mcp.workers.dev/mcp

Route: On my own

Hours: about 7 in total (an estimate from the step's length, I did not track the time)

# Step 04 Notes

## What I built

In this step, I added authentication and company-based access to my MCP server.

Now users can sign in and access their own notes within their company. Each company has its own data, and users can only access notes they are allowed to see.

I also added user roles and limits to make sure users cannot access other companies' notes.

## How identity reaches a tool

The user's identity and company ID come from the verified token. The token contains `sub` (user ID) and `org_id` (company ID).

The user's role is not stored in the token. Instead, the server checks the `member` table in D1 on every request to get the latest role.

This is important because if a user is removed or their role is changed, the change takes effect on the next request without waiting for the token to expire.

I also tested this with the removed-user and demotion tests.

## Tenant isolation decision

I used a separate KV key for each company's users and their notes.

The key format is:

`org:<orgId>:user:<userId>:note:<id>`

The company is selected during the login process in `postLogin`. The company ID and user ID are never taken from the tool input.

This helps prevent users from accessing another company's notes by changing the input.

The tenant isolation tests check that users can only access their own notes.

## Client metadata (CIMD) on Workers

I learned that Cloudflare Workers cannot pin an IP address in the same way as a normal server.

To handle this, I added an allowlist for `chatgpt.com` and `claude.ai`. I also added some security checks:

* Only HTTPS URLs are allowed.
* All redirects are rejected.
* HTTP 304 responses are allowed.
* The request has a 5-second timeout.
* The response size is limited to 64 KB.
* DCR (Dynamic Client Registration) is disabled.

I also added tests in `cimd-fetch.spec.ts`.

One limitation is that IP pinning is not available on Workers, so the allowlist and other checks help reduce the risk.

## Problems I hit

I faced a few problems during this step:

* **npm version conflict:** The latest `oauth-provider` version 1.7.30 was conflicting with my project version 1.7.28. I pinned it to 1.7.28 as well instead of using `--force`.
* **KV namespace issue:** I used the wrong namespace name (`notes`) and also had a duplicate binding. I removed the incorrect setup and created the correct namespace named `learn-mcp-step-04-notes`.
* **Test URL issue:** One test was expecting the production URL, but `.dev.vars` was overriding it. After checking the configuration, I understood why the test was using a different URL.
* **Node.js compatibility:** I found that `nodejs_als` was enough for this project, so I did not need to enable `nodejs_compat`.

## Security notes

I added authentication, company-based data separation, and role checking through D1.

The server checks the user's latest role on every request, which helps when a user is removed or their permissions are changed.

There are still a few things to improve:

* Email verification is not implemented yet.
* Rate limiting currently uses instance memory, so it is not shared across all Worker instances.
* `notify.resourcesChanged()` is not company-specific. However, this is not a major issue in the current stateless server because there are no open resource streams.

## How to run

* Install dependencies: `npm install`
* Run tests: `npm test`
* Start locally: `npm run dev`
* Deploy: `npm run deploy`

## Reflection

1. **What I learned:** I learned how authentication, user roles, company-based access, and tenant isolation work together in an MCP server.

2. **What was difficult:** The npm version conflict, KV namespace setup, and test URL issue took some time to understand. I checked the configuration and fixed these issues one by one.

3. **What I want to learn next:** I want to understand the next step more deeply and learn how to build more secure MCP servers with proper authentication and access control.