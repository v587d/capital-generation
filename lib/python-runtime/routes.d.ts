import type { IncomingMessage, ServerResponse } from 'node:http';
import type { PythonRuntimeManager } from './manager.js';
/** HTTP surface for the settings card and CLI-like clients; auth is enforced by the host WebServer. */
export declare function createPythonRuntimeHandler(manager: PythonRuntimeManager): (req: IncomingMessage, res: ServerResponse) => Promise<void>;
