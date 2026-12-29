import type { Dashboard as Data } from "../../src/shapes";
import { mount, Screen } from "../shared/screen";
import { Dashboard } from "./Dashboard";

mount(<Screen<Data> name="Dashboard">{(props) => <Dashboard {...props} />}</Screen>);
