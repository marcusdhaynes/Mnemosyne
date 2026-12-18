<?php
declare(strict_types=1);
// Draft only. Nothing is enabled unless the deployment supplies a private config
// and independently verifies that the web server provides the direct peer address.
const MN_ORIGIN = 'https://marcusdhaynes.github.io';
const MN_UPSTREAM = 'https://tbrqqjrzknhdnwcpkqro.supabase.co/functions/v1/mnemosyne-managed-backup/';
const MN_CHUNK = 4194304;

function mn_hex(string $s): bool { return preg_match('/\A[a-f0-9]{64}\z/', $s) === 1; }

function mn_private_dir(string $path, string $webroot): ?string {
    if ($path === '' || $webroot === '') return null;
    $a = realpath($path); $b = realpath($webroot);
    if ($a === false || $b === false || $a === $b || str_starts_with($a . '/', $b . '/') ||
        !is_dir($a) || (fileperms($a) & 0077) !== 0) return null;
    return $a;
}

function mn_config(string $path, string $webroot): ?array {
    if ($path === '') return null;
    clearstatcache(true, $path);
    $p = realpath($path);
    if ($p === false || mn_private_dir(dirname($p), $webroot) === null ||
        !is_file($p) || (fileperms($p) & 0077) !== 0 || filesize($p) > 2048) return null;
    $c = json_decode((string)file_get_contents($p), true);
    if (!is_array($c) || ($c['verified_direct_peer'] ?? false) !== true ||
        !mn_hex((string)($c['ingress_key'] ?? '')) || !mn_hex((string)($c['source_key'] ?? '')) ||
        $c['ingress_key'] === $c['source_key']) return null;
    $d = mn_private_dir((string)($c['rate_dir'] ?? ''), $webroot);
    if ($d === null) return null;
    $c['rate_dir'] = $d;
    return $c;
}

function mn_limit(string $dir, string $slot, int $epoch, int $max): ?bool {
    // Fixed slot count; collisions share a cap rather than creating more files.
    if (!preg_match('/\A(?:[a-f0-9]{2}|global)\z/', $slot)) return null;
    $path = $dir . '/' . $slot . '.rate';
    if (is_link($path)) return null;
    $old = umask(0077);
    $f = @fopen($path, 'c+');
    umask($old);
    if ($f === false) return null;
    try {
        if (!flock($f, LOCK_EX) || (fstat($f)['mode'] & 0077) !== 0) return null;
        $s = stream_get_contents($f, 64);
        if ($s === false || ($s !== '' && !preg_match('/\A[0-9]{1,12} [0-9]{1,5}\z/', $s))) return null;
        [$e, $n] = $s === '' ? [0, 0] : array_map('intval', explode(' ', $s));
        if ($e > $epoch) return null;
        if ($e !== $epoch) $n = 0;
        if ($n >= $max) return false;
        $next = $epoch . ' ' . ($n + 1);
        if (!rewind($f) || !ftruncate($f, 0) || fwrite($f, $next) !== strlen($next) || !fflush($f)) return null;
        return true;
    } finally { fclose($f); }
}

function mn_plan(array $srv, ?array $c, int $now): array {
    $origin = (string)($srv['HTTP_ORIGIN'] ?? '');
    $cors = $origin === MN_ORIGIN ? ['Access-Control-Allow-Origin'=>MN_ORIGIN, 'Vary'=>'Origin'] : [];
    $out = static fn(int $status): array => ['status'=>$status, 'cors'=>$cors];
    if (($origin !== '' && $origin !== MN_ORIGIN) ||
        !preg_match('~\A/mnemosyne-managed-backup/(upload|start|chunk)\z~', (string)($srv['REQUEST_URI'] ?? ''), $m)) return $out(404);
    if ($c === null) return $out(503);
    $route = $m[1]; $method = (string)($srv['REQUEST_METHOD'] ?? '');
    if ($method === 'OPTIONS' && $origin === MN_ORIGIN) {
        return ['status'=>204,'cors'=>$cors + [
            'Access-Control-Allow-Methods'=>'POST,OPTIONS',
            'Access-Control-Allow-Headers'=>'Authorization,Content-Type,X-Mnemosyne-Asset,X-Mnemosyne-Size,X-Mnemosyne-Offset,X-Mnemosyne-Chunk',
        ]];
    }
    if ($method !== 'POST') return $out(404);
    // Fail closed rather than substitute any HTTP forwarding header. Operators
    // must independently prove the deployment supplies an actual visitor here.
    $ip = @inet_pton((string)($srv['REMOTE_ADDR'] ?? ''));
    if ($ip === false) return $out(503);
    if (strlen($ip) === 16 && substr($ip, 0, 12) === hex2bin('00000000000000000000ffff')) $ip = substr($ip, 12);
    $source = hash_hmac('sha256', "mnemosyne-source-v1\n".gmdate('Y-m-d', $now)."\n".inet_ntop($ip), hex2bin($c['source_key']));
    $auth = (string)($srv['HTTP_AUTHORIZATION'] ?? '');
    $asset = (string)($srv['HTTP_X_MNEMOSYNE_ASSET'] ?? '');
    $raw = (string)($srv['HTTP_X_MNEMOSYNE_SIZE'] ?? '');
    $len = (string)($srv['CONTENT_LENGTH'] ?? '0');
    if (!preg_match('/\ABearer [a-f0-9]{64}\z/', $auth) || !mn_hex($asset) ||
        !preg_match('/\A[1-9][0-9]{0,9}\z/', $raw) || (int)$raw > 5368709120 ||
        !preg_match('/\A(?:0|[1-9][0-9]{0,7})\z/', $len)) return $out(400);
    $size = (int)$raw; $length = (int)$len;
    $h = ['Authorization: '.$auth, 'X-Mnemosyne-Asset: '.$asset, 'X-Mnemosyne-Size: '.$raw];
    if ($origin !== '') $h[] = 'Origin: '.$origin;
    if ($route === 'start') { if ($length !== 0) return $out(400); }
    else {
        if (($srv['CONTENT_TYPE'] ?? '') !== 'application/octet-stream' || $length < 1 || $length > MN_CHUNK) return $out(400);
        $h[] = 'Content-Type: application/octet-stream';
        if ($route === 'upload' && $length !== $size) return $out(400);
        if ($route === 'chunk') {
            $o = (string)($srv['HTTP_X_MNEMOSYNE_OFFSET'] ?? '');
            $l = (string)($srv['HTTP_X_MNEMOSYNE_CHUNK'] ?? '');
            if (!preg_match('/\A(?:0|[1-9][0-9]{0,9})\z/', $o) || (int)$o >= $size ||
                (int)$o % 262144 !== 0 || $l !== $len || $length !== min(MN_CHUNK, $size-(int)$o)) return $out(400);
            $h[] = 'X-Mnemosyne-Offset: '.$o; $h[] = 'X-Mnemosyne-Chunk: '.$l;
        }
    }
    $rate = mn_limit($c['rate_dir'], substr($source, 0, 2), intdiv($now, 10), 20);
    if ($rate === null) return $out(503);
    if (!$rate) return $out(429);
    $rate = mn_limit($c['rate_dir'], 'global', intdiv($now, 10), 200);
    if ($rate === null) return $out(503);
    if (!$rate) return $out(429);
    $h[] = 'X-Mnemosyne-Ingress-Source: '.$source;
    $h[] = 'X-Mnemosyne-Ingress-Time: '.$now;
    $h[] = 'X-Mnemosyne-Ingress-Signature: '.hash_hmac('sha256', implode("\n", [$now,$source,$route,$asset]), hex2bin($c['ingress_key']));
    return ['status'=>200,'cors'=>$cors,'route'=>$route,'length'=>$length,'headers'=>$h];
}

function mn_forward(array $plan, string $body): array {
    if (!extension_loaded('curl')) return [503, ''];
    $ch = curl_init(MN_UPSTREAM.$plan['route']);
    $out = '';
    curl_setopt_array($ch,[CURLOPT_POST=>true,CURLOPT_POSTFIELDS=>$body,CURLOPT_HTTPHEADER=>$plan['headers'],
        CURLOPT_FOLLOWLOCATION=>false,CURLOPT_PROTOCOLS=>CURLPROTO_HTTPS,CURLOPT_CONNECTTIMEOUT=>5,CURLOPT_TIMEOUT=>32,
        CURLOPT_WRITEFUNCTION=>static function($ch,string $part)use(&$out):int {
            if (strlen($out)+strlen($part)>4096) return 0;
            $out.=$part;return strlen($part);
        }]);
    $ok=curl_exec($ch);$status=(int)curl_getinfo($ch,CURLINFO_RESPONSE_CODE);curl_close($ch);
    if ($ok===false || !in_array($status,[200,400,409,429,503],true) || !is_array(json_decode($out,true))) return [503,''];
    return [$status,$out];
}

function mn_run(): void {
    ini_set('display_errors', '0');
    header('Cache-Control: no-store'); header('Content-Type: application/json'); header('X-Content-Type-Options: nosniff');
    $status = 503; $body = '';
    try {
        if (PHP_INT_SIZE === 8 && ($_SERVER['HTTPS'] ?? '') === 'on' && getenv('MNEMOSYNE_DREAMHOST_ENABLE') === 'reviewed-direct-peer-v1') {
            $config = mn_config((string)getenv('MNEMOSYNE_DREAMHOST_CONFIG'), (string)($_SERVER['DOCUMENT_ROOT'] ?? ''));
            $plan = mn_plan($_SERVER, $config, time());
            foreach ($plan['cors'] as $n=>$v) header($n.': '.$v);
            $status=$plan['status'];
            if ($status===200) {
                $input=file_get_contents('php://input', false, null, 0, $plan['length']+1);
                [$status,$body] = is_string($input)&&strlen($input)===$plan['length'] ? mn_forward($plan,$input) : [400,''];
            }
        }
    } catch (Throwable $e) { $status=503; $body=''; }
    http_response_code($status);
    if ($status!==204) echo $body!==''?$body:'{"error":"Managed backup gateway waiting"}';
}
if (PHP_SAPI !== 'cli') mn_run();
