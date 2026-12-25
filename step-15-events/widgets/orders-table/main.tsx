import { mount, Screen } from "../shared/screen";
import type { OrdersPage } from "../../src/shapes";
import { OrdersTable } from "./OrdersTable";

mount(<Screen<OrdersPage> name="OrdersTable">{(props) => <OrdersTable {...props} />}</Screen>);
