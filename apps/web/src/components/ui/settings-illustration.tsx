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
  adminTools: {
    width: 340,
    height: 210,
    size: "w-(--size-settings-admin-tools-illustration)",
    outline:
      "M25 154h290M49 54h159v100H49zM49 72h159M62 63h4m8 0h4m8 0h4M65 93h72m-72 18h53m-53 18h37M224 112h46l-5 42h-36zM220 105h54m-37 0v-9h20v9m-15 17v22m10-22v22",
    accent:
      "M172 125a28 28 0 1 1 0-56 28 28 0 0 1 0 56zm20-8 22 23m-54-44 9 9 16-18M277 65v22m-11-11h22",
  },
  copySend: {
    width: 330,
    height: 260,
    size: "w-(--size-settings-copy-illustration)",
    outline:
      "M25 202h280M48 138V64h135v30M48 82h135M60 73h4m8 0h4m8 0h4M63 101h52m-52 15h39M117 192v-88h157v88zm0-69h157m-143-10h4m8 0h4m8 0h4M133 142h34m-34 16h43m-43 15h27",
    accent: "M190 153h53m-16-16 16 16-16 16M65 151v31h34m-9-9 9 9-9 9",
  },
  copyReceive: {
    width: 330,
    height: 260,
    size: "w-(--size-settings-copy-illustration)",
    outline:
      "M24 202h282M55 89h220v102H55zM55 108h220M70 99h4m8 0h4m8 0h4M79 132h51m-51 16h42m-42 16h28M208 127h44v43h-44zM219 138h23m-23 9h16m-16 9h20",
    accent: "M166 66v89m-15-15 15 15 15-15m-34 19v13h38v-13M145 62h42m-9-11 9 11-9 11",
  },
  circuitIntegrate: {
    width: 325,
    height: 225,
    size: "w-(--size-settings-circuit-illustration) rounded-lg border border-border",
    outline:
      "M31 82h64v58H31zM31 98h64m135-16h64v58h-64zm0 16h64M46 112h34m-34 12h23m175-12h35m-35 12h23M63 140v26h199v-26",
    accent:
      "M95 112h39m57 0h39m-68 27a27 27 0 1 1 0-54 27 27 0 0 1 0 54zm-11-27 8 8 15-16m-12 35v27",
  },
  circuitBuild: {
    width: 325,
    height: 225,
    size: "w-(--size-settings-circuit-illustration) rounded-lg border border-border",
    outline:
      "M39 54h247v117H39zM39 73h247M54 64h4m8 0h4m8 0h4M100 171v15h125v-15m-162-79v60m13-54h20m-20 17h14m-14 17h20",
    accent:
      "M125 94h40v24h-40zm86 0h43v24h-43zm-53 41h60v22h-60zm7-29h46m-66 12v28h13m75-28v28h-15",
  },
  circuitMonitor: {
    width: 325,
    height: 225,
    size: "w-(--size-settings-circuit-illustration) rounded-lg border border-border",
    outline:
      "M46 53h233v122H46zM46 74h233M60 64h4m8 0h4m8 0h4M73 96v57h179m-155-53h134m-134 26h134m-128 49v15h119v-15",
    accent: "m78 140 45-28 29 15 39-30 24 10 37-25m-10 0h10v10",
  },
  uiBuilder: {
    width: 460,
    height: 360,
    size: "w-(--size-settings-builder-illustration)",
    outline:
      "M31 279h398M62 73h312v197H62zM62 98h312M77 85h5m8 0h5m8 0h5M118 98v172M76 120h30v22H76zm0 38h30v22H76zm0 38h30v22H76zm67-76h125v60H143zm0 79h55v47h-55zm70 0h55v47h-55zm76-101v172m16-145h49m-49 16h35m-35 25h49m-49 16h29m-29 25h49",
    accent:
      "M149 126h113v48H149zM164 142h49m-49 14h32m-36 71 10-12 12 12m47 4h26m-18-13h10m110 16 54 24-20 7-8 21zM392 265l15 17M382 61v32m-16-16h32",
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
