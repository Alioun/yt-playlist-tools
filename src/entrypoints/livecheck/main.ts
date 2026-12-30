import "../../livecheck/livecheck.css"
import { browser } from "wxt/browser"
import { openPage } from "../../livecheck/open"
import { platform } from "../../shared/platform"

void openPage(browser, platform.browser, window)
