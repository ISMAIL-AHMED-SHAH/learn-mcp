import { useState } from "react";
import type { StockPage } from "../../src/shapes";
import { StockRows } from "../library/tables";
import { whole } from "../library/format";
import { textOf, type ScreenProps } from "../shared/screen";
import "../library/library.css";

export function StockTable({ app, data: first, input }: ScreenProps<StockPage>) {
  const [page, setPage] = useState(first);
  const [starts, setStarts] = useState<(string | undefined)[]>([undefined]); // the cursor of every page up to this one
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");

  async function load(show: StockPage["show"], pages: (string | undefined)[]) {
    setBusy(true);
    setProblem("");
    try {
      // The host calls the server as the signed-in user, with the same search as before.
      const { cursor: _, ...same } = input;
      const cursor = pages[pages.length - 1];
      const result = await app.callServerTool({ name: "show_stock", arguments: { ...same, show, ...(cursor ? { cursor } : {}) } });
      if (result.isError || !result.structuredContent) return setProblem(textOf(result) || "The table did not load.");
      setPage(result.structuredContent as StockPage);
      setStarts(pages);
      // The model does not see the screen. Without this it would answer about the page from before.
      app.updateModelContext({ content: [{ type: "text", text: `The user changed the stock table. It now shows:\n${textOf(result)}` }] }).catch(() => {});
    } catch {
      setProblem("The table did not load. Try again.");
    } finally {
      setBusy(false);
    }
  }
  const low = page.show === "running_low";

  return (
    <div>
      <div className="head">
        <div>
          <h1>{low ? "Running low" : "Stock"}</h1>
          <p className="soft" role="status">{whole(page.matching_products)} products{low ? "" : `, ${whole(page.running_low)} running low`}</p>
        </div>
        <div className="controls" role="group" aria-label="Which products">
          <button type="button" aria-pressed={!low} disabled={busy || !low} onClick={() => load("all", [undefined])}>All</button>
          <button type="button" aria-pressed={low} disabled={busy || low} onClick={() => load("running_low", [undefined])}>Running low</button>
        </div>
      </div>
      {problem && <p role="alert" className="problem">{problem}</p>}
      {page.products.length === 0 ? <p className="note">{low ? "Nothing is running low." : "No products match."}</p> : <StockRows rows={page.products} currency={page.currency} busy={busy} />}
      {(starts.length > 1 || page.next_cursor) && (
        <nav className="controls paging" aria-label="Pages">
          <button type="button" disabled={busy || starts.length === 1} onClick={() => load(page.show, starts.slice(0, -1))}>← Previous</button>
          <button type="button" disabled={busy || !page.next_cursor} onClick={() => page.next_cursor && load(page.show, [...starts, page.next_cursor])}>Next →</button>
        </nav>
      )}
    </div>
  );
}
