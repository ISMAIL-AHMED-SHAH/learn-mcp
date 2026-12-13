// Runs one SQL statement you give it and prints the rows. For looking around, not for tools.
import fs from "node:fs";
import { neon } from "@neondatabase/serverless";
const line = fs.readFileSync(".dev.vars", "utf8").split(/\r?\n/).find((l) => l.startsWith("DATABASE_URL="));
const url = new URL(line.slice("DATABASE_URL=".length));
url.searchParams.delete("channel_binding");
const rows = await neon(url.toString()).query(process.argv[2]);
console.table(rows);