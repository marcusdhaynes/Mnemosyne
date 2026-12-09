import {createManagedHandler} from './managed-handler.ts';
Deno.serve(createManagedHandler({env:key=>Deno.env.get(key),fetcher:(input,init)=>fetch(input,init)}));
