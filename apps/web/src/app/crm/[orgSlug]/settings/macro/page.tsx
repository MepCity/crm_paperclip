import { MacroManageScreen } from "@/modules/macros/macro-manage-screen";
import { macroPage } from "@/modules/macros/route";

export { macroPageMetadata as generateMetadata } from "@/modules/macros/route";

export default macroPage("macros.manage.title", (props) => <MacroManageScreen {...props} />);
