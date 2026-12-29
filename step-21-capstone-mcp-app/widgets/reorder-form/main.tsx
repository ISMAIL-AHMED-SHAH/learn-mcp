import type { ReorderForm as Data } from "../../src/shapes";
import { mount, Screen } from "../shared/screen";
import { ReorderForm } from "./ReorderForm";

mount(<Screen<Data> name="Reorder form">{(props) => <ReorderForm {...props} />}</Screen>);
