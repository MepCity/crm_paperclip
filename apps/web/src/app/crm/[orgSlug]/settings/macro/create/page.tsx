import { MacroEditScreen } from "@/modules/macros/macro-edit-screen";
import { macroPage } from "@/modules/macros/route";

export { macroPageMetadata as generateMetadata } from "@/modules/macros/route";

export default macroPage("macros.form.createTitle", (props) => <MacroEditScreen {...props} />);
