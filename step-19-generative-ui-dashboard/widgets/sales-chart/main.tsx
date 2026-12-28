import type { SalesSummary } from "../../src/shapes";
import { mount, Screen } from "../shared/screen";
import { SalesChart } from "./SalesChart";

mount(<Screen<SalesSummary> name="SalesChart">{(props) => <SalesChart {...props} />}</Screen>);
