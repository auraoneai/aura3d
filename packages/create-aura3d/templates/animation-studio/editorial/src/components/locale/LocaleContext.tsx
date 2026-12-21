import React, { createContext, useContext } from "react";
import { localeInfo, type LocaleInfo } from "../../design-tokens";

const LocaleContext = createContext<LocaleInfo>(localeInfo("en"));

/** Locale of the composition being rendered (default "en", LTR). */
export function useEditorialLocale(): LocaleInfo {
  return useContext(LocaleContext);
}

/**
 * Applies `lang` (Han glyph selection, hyphenation) and `dir` (bidi, `text-align: start`)
 * to the whole composition and exposes the locale to overlays for RTL anchor mirroring.
 */
export const LocaleScope: React.FC<{ readonly locale?: string; readonly children: React.ReactNode }> = ({
  locale,
  children
}) => {
  const info = localeInfo(locale);
  return (
    <LocaleContext.Provider value={info}>
      <div lang={info.lang} dir={info.dir} style={{ position: "absolute", inset: 0 }}>
        {children}
      </div>
    </LocaleContext.Provider>
  );
};
