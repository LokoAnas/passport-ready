/** The nine PassReady agents, in pipeline order. */
import { scoutAgent } from "./scout";
import { intakeAgent } from "./intake";
import { readerAgent } from "./reader";
import { resolverAgent } from "./resolver";
import { mapperAgent } from "./mapper";
import { validatorAgent } from "./validator";
import { gapAnalystAgent } from "./gaps";
import { chaseWriterAgent } from "./chase";
import { curatorAgent } from "./curator";

export { scoutAgent, intakeAgent, readerAgent, resolverAgent, mapperAgent, validatorAgent, gapAnalystAgent, chaseWriterAgent, curatorAgent };

export const AGENTS = [
  { n: 1, agent: scoutAgent, label: "Scout", model: "Lightning + Tavily", loop: null },
  { n: 2, agent: intakeAgent, label: "Intake", model: "Lightning", loop: null },
  { n: 3, agent: readerAgent, label: "Reader", model: "Super VL", loop: "supplier replies re-enter here" },
  { n: 4, agent: resolverAgent, label: "Resolver", model: "Lightning + rules", loop: null },
  { n: 5, agent: mapperAgent, label: "Mapper", model: "code + Lightning", loop: null },
  { n: 6, agent: validatorAgent, label: "Validator", model: "rules + Ultra", loop: null },
  { n: 7, agent: gapAnalystAgent, label: "Gap Analyst", model: "catalog + Lightning", loop: null },
  { n: 8, agent: chaseWriterAgent, label: "Chase Writer", model: "Lightning", loop: null },
  { n: 9, agent: curatorAgent, label: "Curator", model: "rules + Lightning", loop: "public facts pre-fill the next customer" },
] as const;
