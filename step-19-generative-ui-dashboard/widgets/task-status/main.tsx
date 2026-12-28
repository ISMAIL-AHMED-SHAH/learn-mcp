import type { ReportStatus } from "../../src/shapes";
import { mount, Screen } from "../shared/screen";
import { TaskStatus } from "./TaskStatus";

mount(<Screen<ReportStatus> name="TaskStatus">{(props) => <TaskStatus {...props} />}</Screen>);
