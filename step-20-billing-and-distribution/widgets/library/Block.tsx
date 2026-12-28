// THE WIDGET LIBRARY. Every screen is put together from the parts in this folder, so they look and behave the same.
//   Block      a title, a note on the right, and what is inside
//   KpiRow     figures: value, change, target
//   Chart      Columns (months) and Ranking (names)
//   DataTable  rows and columns
//   Field      one labelled input of a form
//   Report     a finished report, and Progress for one that is still running
// The parts share these props: title, currency, and rows of { label, orders, units, revenue }.
// They only draw. None of them calls the server, and none writes HTML: React turns every name into text.
import type { ReactNode } from "react";
import "./library.css";

export function Block({ title, note, children }: { title: string; note?: ReactNode; children: ReactNode }) {
  return (
    <section className="block">
      <div className="head">
        <h2>{title}</h2>
        {note && <span className="soft">{note}</span>}
      </div>
      {children}
    </section>
  );
}
