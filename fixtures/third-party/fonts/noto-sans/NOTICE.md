# Noto Sans Regular (Latin-1 subset)

- Source: `NotoSans-Regular.ttf`, Version 2.015, from https://github.com/notofonts/notofonts.github.io
  (`fonts/NotoSans/hinted/ttf/`), SHA-256 `478c558ea716033cd60c03438f628dfa75694dcf6b5f6d505a2f05fd2b4f3823`.
- Copyright 2022 The Noto Project Authors (https://github.com/notofonts/latin-greek-cyrillic).
- Licence: SIL Open Font License 1.1, full text in `OFL.txt`. Noto Sans declares no Reserved Font Name.
- Modification: subsetted to Basic Latin, Latin-1 Supplement and a few symbols with fontTools 4.62.1 `pyftsubset`
  (hinting and OpenType layout removed). Command: see `tools/fonts/embed-noto-sans.mjs`.
- Use: the built-in 3DM importer draws annotation text from these outlines (`packages/assets/src/fonts/`), loaded
  only when an archive contains annotations.
