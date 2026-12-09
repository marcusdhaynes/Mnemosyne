// Intentionally omitted from the routine deployment tree and workflows.
import {createImportProof} from './handler.ts';
Deno.serve(createImportProof({env:key=>Deno.env.get(key),fetcher:(input,init)=>fetch(input,init)}));
