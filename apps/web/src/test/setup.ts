import { configure } from "@testing-library/react";

// Pickers and other windows are fetched when they are first opened. The first test of a file that
// opens one waits for that code, longer than the one second of the library on a busy machine.
configure({ asyncUtilTimeout: 20_000 });
