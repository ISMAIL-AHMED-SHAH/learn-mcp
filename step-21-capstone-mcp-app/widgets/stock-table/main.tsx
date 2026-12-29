import type { StockPage as Data } from "../../src/shapes";
import { mount, Screen } from "../shared/screen";
import { StockTable } from "./StockTable";

mount(<Screen<Data> name="Stock table">{(props) => <StockTable {...props} />}</Screen>);
