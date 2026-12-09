<?php
declare(strict_types=1);
require __DIR__.'/../infrastructure/managed-backup/dreamhost-gateway.php';
function check(bool $ok,string $what):void { if (!$ok) throw new RuntimeException($what); }
$dir=sys_get_temp_dir().'/mn-dreamhost-fixture-'.bin2hex(random_bytes(8));
mkdir($dir,0700);mkdir($dir.'/web',0700);mkdir($dir.'/private',0700);mkdir($dir.'/private/state',0700);
try {
 $web=$dir.'/web';$private=$dir.'/private';
 $path=$private.'/config.json';
 $candidate=['verified_direct_peer'=>true,'ingress_key'=>str_repeat('a',64),'source_key'=>str_repeat('b',64),'rate_dir'=>$private.'/state'];
 file_put_contents($path,json_encode($candidate));chmod($path,0600);
 $c=mn_config($path,$web);check($c!==null,'private config refused');
 file_put_contents($web.'/config.json',json_encode($candidate));chmod($web.'/config.json',0600);
 check(mn_config($web.'/config.json',$web)===null,'public config must fail');
 chmod($path,0644);check(mn_config($path,$web)===null,'group/world readable keys fail');chmod($path,0600);
 $asset=hash('sha256','abc');
 $s=['REQUEST_URI'=>'/mnemosyne-managed-backup/upload','REQUEST_METHOD'=>'POST','REMOTE_ADDR'=>'192.0.2.3',
 'HTTP_ORIGIN'=>MN_ORIGIN,'HTTP_AUTHORIZATION'=>'Bearer '.str_repeat('c',64),'HTTP_X_MNEMOSYNE_ASSET'=>$asset,
 'HTTP_X_MNEMOSYNE_SIZE'=>'3','CONTENT_TYPE'=>'application/octet-stream','CONTENT_LENGTH'=>'3'];
 $now=1796800782;
 check(mn_plan($s,null,$now)['status']===503,'disabled');
 check(mn_plan(array_replace($s,['REQUEST_URI'=>'/mnemosyne-managed-backup/health']),$c,$now)['status']===404,'no health proxy');
 check(mn_plan(array_replace($s,['REQUEST_URI'=>$s['REQUEST_URI'].'?foo=x']),$c,$now)['status']===404,'no arbitrary query');
 check(mn_plan(array_replace($s,['HTTP_ORIGIN'=>'https://example.invalid']),$c,$now)['status']===404,'no wrong-origin forwarding');
 $pre=mn_plan(array_replace($s,['REQUEST_METHOD'=>'OPTIONS']),$c,$now);
 check($pre['status']===204&&$pre['cors']['Access-Control-Allow-Origin']===MN_ORIGIN,'browser preflight');
 check(mn_plan(array_replace($s,['REMOTE_ADDR'=>'','HTTP_X_FORWARDED_FOR'=>'192.0.2.9']),$c,$now)['status']===503,'no forwarding header provenance');
 check(mn_plan(array_replace($s,['CONTENT_LENGTH'=>'4194305']),$c,$now)['status']===400,'bounded body');
 $plan=mn_plan($s+['HTTP_X_FORWARDED_FOR'=>'192.0.2.9','HTTP_X_MNEMOSYNE_INGRESS_SIGNATURE'=>str_repeat('d',64)],$c,$now);
 $source=hash_hmac('sha256',"mnemosyne-source-v1\n".gmdate('Y-m-d',$now)."\n192.0.2.3",hex2bin($c['source_key']));
 $proof=hash_hmac('sha256',implode("\n",[$now,$source,'upload',$asset]),hex2bin($c['ingress_key']));
 check($plan['status']===200&&$plan['length']===3&&in_array('X-Mnemosyne-Ingress-Source: '.$source,$plan['headers'],true)&&
 in_array('X-Mnemosyne-Ingress-Signature: '.$proof,$plan['headers'],true),'exact signed isolated relay contract');
 check(!str_contains(implode("\n",$plan['headers']),'192.0.2.'),'no raw peer address forwarding');
 $start=mn_plan(array_replace($s,['REQUEST_URI'=>'/mnemosyne-managed-backup/start','CONTENT_LENGTH'=>'0','HTTP_X_MNEMOSYNE_SIZE'=>'4194307']),$c,$now);
 check($start['status']===200&&$start['length']===0,'resumable start');
 $chunk=mn_plan(array_replace($s,['REQUEST_URI'=>'/mnemosyne-managed-backup/chunk','HTTP_X_MNEMOSYNE_SIZE'=>'4194307','HTTP_X_MNEMOSYNE_OFFSET'=>'4194304','HTTP_X_MNEMOSYNE_CHUNK'=>'3']),$c,$now);
 check($chunk['status']===200&&$chunk['length']===3,'resumable final chunk');
 for($i=3;$i<20;++$i) check(mn_plan($s,$c,$now)['status']===200,'allowed bounded window');
 check(mn_plan($s,$c,$now)['status']===429,'request cap');
 check(mn_plan($s,$c,$now+10)['status']===200,'window resets');
 check(count(glob($private.'/state/*.rate'))===2,'fixed storage cardinality');
 echo "PHP signed ingress fixture passed; no external network\n";
} finally {
 foreach(glob($private.'/state/*') as $f) unlink($f);
 unlink($path);unlink($web.'/config.json');rmdir($private.'/state');rmdir($private);rmdir($web);rmdir($dir);
}
