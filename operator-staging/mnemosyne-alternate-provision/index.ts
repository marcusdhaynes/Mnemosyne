// Deliberately outside supabase/functions and not invoked by regular deployment.
import {operatorOnly} from './handler.ts';
Deno.serve(req=>operatorOnly(req,{env:key=>Deno.env.get(key),fetcher:fetch}));
