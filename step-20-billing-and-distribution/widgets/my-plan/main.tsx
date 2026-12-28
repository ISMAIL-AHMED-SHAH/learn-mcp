import type { MyPlan as Plan } from "../../src/shapes";
import { mount, Screen } from "../shared/screen";
import { MyPlan } from "./MyPlan";

mount(<Screen<Plan> name="MyPlan">{(props) => <MyPlan {...props} />}</Screen>);
