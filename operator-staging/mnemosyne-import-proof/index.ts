// Intentionally omitted from the routine deployment tree and workflows.
import {createImportProof} from './handler.ts';
import {projectLegacyBearerSha256} from './operator-config.ts';
Deno.serve(createImportProof({projectLegacyBearerSha256,env:key=>Deno.env.get(key),fetcher:(input,init)=>fetch(input,init)}));
