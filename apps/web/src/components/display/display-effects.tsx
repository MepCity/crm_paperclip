"use client";

import { useDisplay } from "./display-provider";
import { LandmarkFrames } from "./landmarks";
import { Magnifier, ReadingFocus, ScreenFlash } from "./screen-aids";
import { useStandardOrder } from "./standard-order";

/** The settings that need more than a style sheet; each does nothing while it is switched off. */
export function DisplayEffects() {
  const { settings } = useDisplay();
  useStandardOrder(settings.standardOrder);
  return (
    <>
      {settings.magnify ? <Magnifier /> : null}
      {settings.readingFocus ? <ReadingFocus /> : null}
      {settings.flash ? <ScreenFlash /> : null}
      {settings.landmarks ? <LandmarkFrames /> : null}
    </>
  );
}
