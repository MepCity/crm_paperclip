import { MacroViewScreen } from "@/modules/macros/macro-view-screen";
import { macroPage } from "@/modules/macros/route";

export { macroPageMetadata as generateMetadata } from "@/modules/macros/route";

export default macroPage("macros.view.title", (props) => <MacroViewScreen {...props} />);
