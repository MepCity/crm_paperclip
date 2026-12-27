const drawings = {
  domain: {
    width: 460,
    height: 160,
    size: "w-(--size-settings-domain-illustration)",
    outline:
      "M18 116V46a7 7 0 0 1 7-7h103a7 7 0 0 1 7 7v70H18Zm-7 10h131M59 116v10m35-10v10M18 57h117m-104-9h4m7 0h4m7 0h4M33 73h59M33 86h45m-45 13h27",
    accent:
      "M230 27c14 12 28 17 45 19v28c0 26-17 43-45 56-28-13-45-30-45-56V46c17-2 31-7 45-19Zm-16 48 12 12 23-25M448 80a43 43 0 1 1-86 0 43 43 0 0 1 86 0Zm-25 0c0 24-8 43-18 43s-18-19-18-43 8-43 18-43 18 19 18 43Zm-61 0h86m-77-25h68m-68 50h68",
    dashed: "M143 80h34m107 0h68",
  },
  review: {
    width: 220,
    height: 134,
    size: "w-(--size-settings-feature-illustration)",
    outline:
      "M29 113V65a5 5 0 0 1 5-5h82a5 5 0 0 1 5 5v48H29Zm0-39h92M43 87h44m-44 12h32M13 113h194m-57-55a15 15 0 1 0 0-30 15 15 0 0 0 0 30Zm-23 55 5-29c2-12 10-18 19-18 12 0 19 8 24 15l12 10 11-14m-46 36 8-21 22 12a9 9 0 0 0 11-2l13-18",
    accent: "M63 35h52v20H63zM73 45h29m84 22 21 8-7 18",
  },
  reports: {
    width: 220,
    height: 134,
    size: "w-(--size-settings-feature-illustration)",
    outline:
      "M28 103V26a5 5 0 0 1 5-5h154a5 5 0 0 1 5 5v77a5 5 0 0 1-5 5H33a5 5 0 0 1-5-5Zm0-65h164M41 30h4m6 0h4m6 0h4M71 108v11h78v-11M50 88V53m0 35h113",
    accent: "M62 84V72h16v12m13 0V61h16v23m13 0V68h16v16m13 0V51h16v33",
  },
  model: {
    width: 330,
    height: 180,
    size: "w-(--size-settings-model-illustration)",
    outline:
      "M22 151h286m-265 0v-37h241v37M74 114v-10h54v10m-51-10V74h47v30M140 110l12-16h31l12 7 30-9m-75 59v-37m71 37v-37m-17-61a17 17 0 1 1-34 0 17 17 0 0 1 34 0Zm-43 41 8-12c9-12 29-12 38 2l5 9",
    accent:
      "M34 26h76v36H34zM34 37h76m-63 12h17m7 0h25m134-24h65v50h-65zm0 12h65m-53 13h40m-40 12h24m-135-6h20m64 0h15",
  },
  sandbox: {
    width: 144,
    height: 96,
    size: "w-(--size-settings-sandbox-illustration)",
    outline: "m13 34 29-14 29 14v31L42 80 13 65V34Zm0 0 29 15 29-15M42 49v31",
    accent: "m75 33 28-14 28 14v31l-28 15-28-15V33Zm0 0 28 15 28-15m-28 15v31",
  },
  queries: {
    width: 260,
    height: 154,
    size: "w-(--size-settings-code-illustration)",
    outline:
      "M27 29h148v93H27zM27 47h148m-136-9h4m7 0h4m7 0h4M42 62h93m-93 14h64m-64 14h42m-42 14h55",
    accent: "M202 84a31 31 0 1 1-62 0 31 31 0 0 1 62 0Zm-10 24 32 27M157 84h28m-14-14v28",
  },
  scripts: {
    width: 260,
    height: 154,
    size: "w-(--size-settings-code-illustration)",
    outline: "M33 32h178v93H33zM33 51h178m-165-9h4m7 0h4m7 0h4m35 83v12h30v-12m-46 12h62",
    accent: "m98 69-20 17 20 17m48-34 20 17-20 17m-15-40-18 46",
  },
} as const;

export function SettingsIllustration({ kind }: { kind: keyof typeof drawings }) {
  const drawing = drawings[kind];
  return (
    <svg
      aria-hidden="true"
      width={drawing.width}
      height={drawing.height}
      viewBox={`0 0 ${drawing.width} ${drawing.height}`}
      className={`h-auto max-w-full ${drawing.size}`}
      fill="none"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d={drawing.outline} stroke="var(--color-illustration-ink)" />
      <path d={drawing.accent} stroke="var(--color-primary)" />
      {"dashed" in drawing && (
        <path d={drawing.dashed} stroke="var(--color-illustration-ink)" strokeDasharray="4 6" />
      )}
    </svg>
  );
}
