// Node globals some Cardano libraries expect. Imported first by main.ts.
import { Buffer } from "buffer";
import process from "process";

const g = globalThis as unknown as { Buffer?: typeof Buffer; global?: typeof globalThis; process?: unknown };
g.Buffer ??= Buffer;
g.global ??= globalThis;
g.process ??= process;
