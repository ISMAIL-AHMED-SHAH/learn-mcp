// Is the server's answer the oracle's answer? No network here, so test/oracle.spec.ts tests it.

// "totals.revenue", "rows.0.label", "rows.*.label" (all of them), "rows.product=Stapler.units_sold" (the one row)
export function valueAt(result, path) {
  let here = [result];
  let many = false;
  for (const part of path.split(".")) {
    const [key, wanted] = part.split("=");
    if (part === "*") {
      many = true;
      here = here.flat();
    } else if (wanted !== undefined) {
      here = here.flat().filter((row) => row[key] === wanted);
    } else {
      here = here.map((value) => value?.[part]);
    }
  }
  return many ? here : here[0];
}

// The rows of the first table in oracle.md that has an "Answer" column: number of the case -> the answer.
export function readAnswers(markdown) {
  const cells = (line) => line.split("|").slice(1, -1).map((cell) => cell.trim());
  const lines = markdown.split(/\r?\n/);
  const top = lines.findIndex((line) => line.startsWith("|") && cells(line).includes("Answer"));
  if (top === -1) throw new Error('oracle.md has no table with an "Answer" column.');
  const column = cells(lines[top]).indexOf("Answer");
  const answers = new Map();
  for (const line of lines.slice(top + 2)) {
    if (!line.startsWith("|")) break;
    answers.set(Number(cells(line)[0]), cells(line)[column]);
  }
  return answers;
}

// 1,234.50 -> 1234.5. Anything that is not a plain number is refused, so a typing mistake is not read as 0.
function number(text) {
  const plain = String(text).replace(/,(?=\d{3}(\D|$))/g, "");
  if (!/^-?\d+(\.\d+)?$/.test(plain)) throw new Error(`"${text}" is not a number.`);
  return Number(plain);
}

const words = (text) => String(text).trim().toLowerCase();

// The match rule: money to the cent, numbers exactly, text without upper and lower case, a list in the same order.
export function same(match, answer, actual) {
  if (actual === undefined || actual === null) return false;
  if (match === "money") return Math.round(number(answer) * 100) === Math.round(actual * 100);
  if (match === "number") return number(answer) === actual;
  if (match === "text") return words(answer) === words(actual);
  if (match === "list") {
    const wanted = answer.split(",").map(words);
    return wanted.length === actual.length && wanted.every((item, i) => item === words(actual[i]));
  }
  throw new Error(`Unknown match rule: ${match}`);
}
