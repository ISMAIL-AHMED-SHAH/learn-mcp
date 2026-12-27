import type { OrderForm as OrderFormData } from "../../src/shapes";
import { mount, Screen } from "../shared/screen";
import { OrderForm } from "./OrderForm";

mount(<Screen<OrderFormData> name="OrderForm">{(props) => <OrderForm {...props} />}</Screen>);
