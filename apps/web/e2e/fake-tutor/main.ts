// Starts the e2e fake Messages API (#75). Only playwright.config.ts runs this; see fake-anthropic.ts.
import { FAKE_TUTOR_PORT, createFakeAnthropic } from "./fake-anthropic.ts";

const port = Number(process.env["FAKE_ANTHROPIC_PORT"] ?? FAKE_TUTOR_PORT);
const server = createFakeAnthropic();
server.listen(port, "127.0.0.1", () => console.log(`[fake-anthropic] listening on http://127.0.0.1:${port}`));
const stop = () => server.close(() => process.exit(0));
process.on("SIGINT", stop);
process.on("SIGTERM", stop);
