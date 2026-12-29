// The plan and the units used. There is no payment in here on purpose: the button asks the app to open this server's
// own page in the browser, and the person pays on Stripe's page from there.
import { useState } from "react";
import type { MyPlan as Plan } from "../../src/shapes";
import type { ScreenProps } from "../shared/screen";
import { Block } from "../library/Block";
import "../library/library.css";
import "./my-plan.css";

const number = (n: number) => new Intl.NumberFormat().format(n);

export function MyPlan({ app, data }: ScreenProps<Plan>) {
  const [problem, setProblem] = useState("");
  const { manage_url: url } = data;

  async function open(address: string) {
    setProblem("");
    const opened = await app.openLink({ url: address }).then((r) => !r.isError, () => false);
    if (!opened) setProblem(`This app did not open the page. Open it yourself: ${address}`);
  }

  return (
    <>
      <div className="head">
        <h1>{data.plan_title} plan</h1>
        <span className="soft">Starts again on {data.resets_on}</span>
      </div>
      <progress aria-label="Units used this month" value={Math.min(data.units_used, data.units_limit)} max={data.units_limit} />
      <p><b>{number(data.units_used)}</b> of {number(data.units_limit)} units used, {number(data.units_left)} left</p>
      {data.units_left === 0 && <p role="alert" className="problem">The limit is reached. Other tools stop until {data.resets_on}, or until the plan is bigger.</p>}
      {data.payment_problem && <p className="problem">The last payment failed. Stripe is trying again.</p>}
      {data.ends_on && <p className="problem">This plan was cancelled. Its last day is {data.ends_on}.</p>}
      <p className="soft costs">
        A tool call is {data.costs.tool_call} unit, an import 1 unit for every {data.costs.import_rows_per_unit} rows, a sales report {data.costs.report_per_year} units a year.
      </p>
      {data.plans.length > 0 && (
        <Block title="Plans">
          <div className="scroll">
            <table>
              <thead><tr><th>Plan</th><th className="number">A month</th><th className="number">Units a month</th></tr></thead>
              <tbody>
                {data.plans.map((p) => (
                  <tr key={p.title}>
                    <td>{p.title}{p.title === data.plan_title && <span className="soft"> (yours)</span>}</td>
                    <td className="number">${number(p.usd_per_month)}</td>
                    <td className="number">{number(p.units)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="controls manage">
            {url
              ? <button type="button" className="main" onClick={() => void open(url)}>{data.plan === "free" ? "Choose a plan" : "Change the plan"}</button>
              : <span className="soft">An owner or admin of your company can change the plan.</span>}
          </div>
        </Block>
      )}
      {problem && <p role="alert" className="problem">{problem}</p>}
    </>
  );
}
