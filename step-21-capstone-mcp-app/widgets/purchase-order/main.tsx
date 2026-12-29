import type { PurchaseOrder as Data } from "../../src/shapes";
import { mount, Screen } from "../shared/screen";
import { PurchaseOrder } from "./PurchaseOrder";

mount(<Screen<Data> name="Purchase order">{(props) => <PurchaseOrder {...props} />}</Screen>);
