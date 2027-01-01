<?php
declare(strict_types=1);

require_once __DIR__ . '/google-oauth-route.php';

const KAR_GOOGLE_AUTHORIZE = 'https://accounts.google.com/o/oauth2/v2/auth';
const KAR_GOOGLE_TOKEN = 'https://oauth2.googleapis.com/token';
const KAR_GOOGLE_CERTS = 'https://www.googleapis.com/oauth2/v3/certs';
const KAR_GOOGLE_STATE_SECONDS = 900;
const KAR_GOOGLE_PENDING_COOKIE = 'karstation-google-oauth';

function kar_google_configured(array $config): bool {
    $id = trim($config['GOOGLE_CLIENT_ID'] ?? '');
    $secret = trim($config['GOOGLE_CLIENT_SECRET'] ?? '');
    return $id !== '' && $secret !== '';
}

function kar_google_callback_url(string $publicOrigin): string {
    return rtrim($publicOrigin, '/') . '/api/auth/google/callback';
}

function kar_google_safe_return(?string $value): string {
    $value = (string) $value;
    if ($value === '' || $value[0] !== '/') {
        return '/';
    }
    if (str_starts_with($value, '//') || str_contains($value, '://')) {
        return '/';
    }
    return $value;
}

function kar_google_pack_state(string $intent, string $destination): string {
    $intent = $intent === 'signup' ? 'signup' : 'login';
    return $intent . ':' . kar_google_safe_return($destination);
}

function kar_google_unpack_state(string $packed): array {
    if (preg_match('/^(signup|login):(.*)$/s', $packed, $m)) {
        return ['intent' => $m[1], 'destination' => kar_google_safe_return($m[2])];
    }
    return ['intent' => 'login', 'destination' => kar_google_safe_return($packed)];
}

function kar_google_b64url(string $binary): string {
    return rtrim(strtr(base64_encode($binary), '+/', '-_'), '=');
}

function kar_google_b64url_decode(string $value): string {
    $padded = strtr($value, '-_', '+/');
    $pad = strlen($padded) % 4;
    if ($pad > 0) {
        $padded .= str_repeat('=', 4 - $pad);
    }
    $raw = base64_decode($padded, true);
    return $raw === false ? '' : $raw;
}

function kar_google_state_pepper(array $config): string {
    $key = trim($config['KAR_LOOKUP_API_KEY'] ?? '');
    if ($key === '') {
        $key = trim($config['GOOGLE_CLIENT_SECRET'] ?? '');
    }
    return 'karstation-google-oauth:v1:' . $key;
}

function kar_google_seal_pending(array $config, array $pending): string {
    $json = json_encode($pending, JSON_UNESCAPED_SLASHES);
    if ($json === false) {
        return '';
    }
    $payload = kar_google_b64url($json);
    $sig = kar_google_b64url(hash_hmac('sha256', $payload, kar_google_state_pepper($config), true));
    return $payload . '.' . $sig;
}

/** @return ?array<string, mixed> */
function kar_google_unseal_pending(array $config, string $sealed): ?array {
    $parts = explode('.', $sealed, 2);
    if (count($parts) !== 2 || $parts[0] === '' || $parts[1] === '') {
        return null;
    }
    $expected = kar_google_b64url(hash_hmac('sha256', $parts[0], kar_google_state_pepper($config), true));
    if (!hash_equals($expected, $parts[1])) {
        return null;
    }
    $json = kar_google_b64url_decode($parts[0]);
    $data = json_decode($json, true);
    return is_array($data) ? $data : null;
}

function kar_google_set_pending_cookie(string $sealed): void {
    $secure = '; Secure';
    header(
        'Set-Cookie: ' . KAR_GOOGLE_PENDING_COOKIE . '=' . rawurlencode($sealed)
        . '; Path=/; HttpOnly; SameSite=Lax; Max-Age=' . KAR_GOOGLE_STATE_SECONDS . $secure,
        false,
    );
}

function kar_google_clear_pending_cookie(): void {
    $secure = '; Secure';
    header(
        'Set-Cookie: ' . KAR_GOOGLE_PENDING_COOKIE . '=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0' . $secure,
        false,
    );
}

/** @return ?array<string, mixed> */
function kar_google_load_pending(array $config, string $state): ?array {
    $raw = $_COOKIE[KAR_GOOGLE_PENDING_COOKIE] ?? '';
    if (is_string($raw) && $raw !== '') {
        $pending = kar_google_unseal_pending($config, rawurldecode($raw));
        if (is_array($pending)
            && ($pending['state'] ?? '') === $state
            && (int) ($pending['expires'] ?? 0) >= time()) {
            return $pending;
        }
    }
    if (session_status() !== PHP_SESSION_ACTIVE) {
        session_start();
    }
    $pending = $_SESSION['kar_google_oauth'] ?? null;
    if (is_array($pending)
        && ($pending['state'] ?? '') === $state
        && (int) ($pending['expires'] ?? 0) >= time()) {
        return $pending;
    }
    return null;
}

function kar_google_begin(array $config, string $publicOrigin): void {
    if (session_status() !== PHP_SESSION_ACTIVE) {
        session_start();
    }
    $intent = ($_GET['intent'] ?? '') === 'signup' ? 'signup' : 'login';
    $destination = kar_google_pack_state($intent, kar_google_safe_return($_GET['return'] ?? '/'));
    $verifier = kar_google_b64url(random_bytes(32));
    $challenge = kar_google_b64url(hash('sha256', $verifier, true));
    $nonce = bin2hex(random_bytes(16));
    $state = bin2hex(random_bytes(16));
    $pending = [
        'state' => $state,
        'verifier' => $verifier,
        'nonce' => $nonce,
        'destination' => $destination,
        'expires' => time() + KAR_GOOGLE_STATE_SECONDS,
    ];
    $_SESSION['kar_google_oauth'] = $pending;
    $sealed = kar_google_seal_pending($config, $pending);
    if ($sealed !== '') {
        kar_google_set_pending_cookie($sealed);
    }
    $params = [
        'client_id' => trim($config['GOOGLE_CLIENT_ID']),
        'redirect_uri' => kar_google_callback_url($publicOrigin),
        'response_type' => 'code',
        'scope' => 'openid email profile',
        'state' => $state,
        'nonce' => $nonce,
        'code_challenge' => $challenge,
        'code_challenge_method' => 'S256',
        'prompt' => 'select_account',
    ];
    header('Cache-Control: no-store');
    header('Location: ' . KAR_GOOGLE_AUTHORIZE . '?' . http_build_query($params), true, 302);
    exit;
}

/** @return array{ok:bool,error?:string,email?:string,name?:string} */
function kar_google_exchange_and_verify(array $config, string $publicOrigin, string $code, string $verifier, string $nonce): array {
    if ($verifier === '') {
        return ['ok' => false, 'error' => 'This Google sign-in attempt has expired. Start again.'];
    }
    $body = http_build_query([
        'client_id' => trim($config['GOOGLE_CLIENT_ID']),
        'client_secret' => trim($config['GOOGLE_CLIENT_SECRET']),
        'code' => $code,
        'code_verifier' => $verifier,
        'grant_type' => 'authorization_code',
        'redirect_uri' => kar_google_callback_url($publicOrigin),
    ]);
    $ch = curl_init(KAR_GOOGLE_TOKEN);
    curl_setopt_array($ch, [
        CURLOPT_POST => true,
        CURLOPT_POSTFIELDS => $body,
        CURLOPT_HTTPHEADER => ['Accept: application/json', 'Content-Type: application/x-www-form-urlencoded'],
        CURLOPT_RETURNTRANSFER => true,
        CURLOPT_TIMEOUT => 30,
    ]);
    $raw = curl_exec($ch);
    $status = (int) curl_getinfo($ch, CURLINFO_HTTP_CODE);
    curl_close($ch);
    if ($raw === false || $status < 200 || $status >= 300) {
        return ['ok' => false, 'error' => 'Google did not accept this sign-in.'];
    }
    $json = json_decode((string) $raw, true);
    $idToken = is_array($json) ? (string) ($json['id_token'] ?? '') : '';
    if ($idToken === '') {
        return ['ok' => false, 'error' => 'Google did not accept this sign-in.'];
    }
    $identity = kar_google_verify_id_token($idToken, trim($config['GOOGLE_CLIENT_ID']), $nonce);
    if ($identity === null) {
        return ['ok' => false, 'error' => 'Google did not confirm this account.'];
    }
    return ['ok' => true, 'email' => $identity['email'], 'name' => $identity['name']];
}

/** @return ?array{email:string,name:string} */
function kar_google_verify_id_token(string $idToken, string $clientId, string $nonce): ?array {
    $parts = explode('.', $idToken);
    if (count($parts) !== 3) {
        return null;
    }
    $header = json_decode(kar_google_b64url_decode($parts[0]), true);
    $payload = json_decode(kar_google_b64url_decode($parts[1]), true);
    if (!is_array($header) || !is_array($payload) || ($header['alg'] ?? '') !== 'RS256') {
        return null;
    }
    if (!in_array($payload['iss'] ?? '', ['https://accounts.google.com', 'accounts.google.com'], true)) {
        return null;
    }
    if (($payload['aud'] ?? '') !== $clientId || ($payload['nonce'] ?? '') !== $nonce) {
        return null;
    }
    if ((int) ($payload['exp'] ?? 0) <= time()) {
        return null;
    }
    if (($payload['email_verified'] ?? false) !== true) {
        return null;
    }
    $email = (string) ($payload['email'] ?? '');
    if (!preg_match('/^[^\s@]{1,64}@[^\s@]{1,190}$/', $email)) {
        return null;
    }
    $sig = kar_google_b64url_decode($parts[2]);
    $signed = $parts[0] . '.' . $parts[1];
    $certs = kar_google_fetch_certs();
    $kid = (string) ($header['kid'] ?? '');
    if ($kid === '' || !isset($certs[$kid])) {
        return null;
    }
    $key = openssl_pkey_get_public($certs[$kid]);
    if ($key === false) {
        return null;
    }
    $ok = openssl_verify($signed, $sig, $key, OPENSSL_ALGO_SHA256);
    if ($ok !== 1) {
        return null;
    }
    $name = (string) ($payload['name'] ?? $email);
    $name = preg_replace('/[^\p{L}\p{N} .\'-]/u', '', $name) ?: $email;
    return ['email' => $email, 'name' => mb_substr($name, 0, 120)];
}

/** @return array<string, string> */
function kar_google_fetch_certs(): array {
    $ch = curl_init(KAR_GOOGLE_CERTS);
    curl_setopt_array($ch, [
        CURLOPT_HTTPHEADER => ['Accept: application/json'],
        CURLOPT_RETURNTRANSFER => true,
        CURLOPT_TIMEOUT => 15,
    ]);
    $raw = curl_exec($ch);
    curl_close($ch);
    if ($raw === false) {
        return [];
    }
    $json = json_decode((string) $raw, true);
    $keys = is_array($json['keys'] ?? null) ? $json['keys'] : [];
    $out = [];
    foreach ($keys as $jwk) {
        if (!is_array($jwk) || empty($jwk['kid'])) {
            continue;
        }
        $pem = kar_google_jwk_to_pem($jwk);
        if ($pem !== '') {
            $out[(string) $jwk['kid']] = $pem;
        }
    }
    return $out;
}

/** @param array<string, mixed> $jwk */
function kar_google_jwk_to_pem(array $jwk): string {
    if (($jwk['kty'] ?? '') !== 'RSA' || empty($jwk['n']) || empty($jwk['e'])) {
        return '';
    }
    $n = kar_google_b64url_decode((string) $jwk['n']);
    $e = kar_google_b64url_decode((string) $jwk['e']);
    if ($n === '' || $e === '') {
        return '';
    }
    $modulus = "\x00" . $n;
    $exponent = $e;
    $modEnc = "\x02" . kar_google_der_length(strlen($modulus)) . $modulus;
    $expEnc = "\x02" . kar_google_der_length(strlen($exponent)) . $exponent;
    $seq = "\x30" . kar_google_der_length(strlen($modEnc . $expEnc)) . $modEnc . $expEnc;
    $bitString = "\x03" . kar_google_der_length(strlen($seq) + 1) . "\x00" . $seq;
    $rsaOid = hex2bin('300d06092a864886f70d0101010500');
    $outer = "\x30" . kar_google_der_length(strlen($rsaOid . $bitString)) . $rsaOid . $bitString;
    return "-----BEGIN PUBLIC KEY-----\n" . chunk_split(base64_encode($outer), 64, "\n") . "-----END PUBLIC KEY-----\n";
}

function kar_google_der_length(int $length): string {
    if ($length < 0x80) {
        return chr($length);
    }
    $bytes = '';
    $n = $length;
    while ($n > 0) {
        $bytes = chr($n & 0xff) . $bytes;
        $n >>= 8;
    }
    return chr(0x80 | strlen($bytes)) . $bytes;
}

/** @return array{status:int,body:string,cookies:list<string>} */
function kar_worker_json_post(array $config, string $proxyBase, string $path, array $payload, array $extraHeaders = []): array {
    $target = rtrim($proxyBase, '/') . $path;
    $proxyOrigin = rtrim($proxyBase, '/');
    $headers = [
        'Accept: application/json',
        'Content-Type: application/json',
        'Origin: ' . $proxyOrigin,
    ];
    foreach ($extraHeaders as $header) {
        if (is_string($header) && $header !== '') {
            $headers[] = $header;
        }
    }
    $ch = curl_init($target);
    curl_setopt_array($ch, [
        CURLOPT_POST => true,
        CURLOPT_POSTFIELDS => json_encode($payload),
        CURLOPT_HTTPHEADER => $headers,
        CURLOPT_RETURNTRANSFER => true,
        CURLOPT_HEADER => true,
        CURLOPT_TIMEOUT => 60,
    ]);
    $raw = curl_exec($ch);
    $status = (int) curl_getinfo($ch, CURLINFO_HTTP_CODE);
    $headerSize = (int) curl_getinfo($ch, CURLINFO_HEADER_SIZE);
    curl_close($ch);
    if ($raw === false) {
        return ['status' => 0, 'body' => '', 'cookies' => []];
    }
    $headers = substr($raw, 0, $headerSize);
    $body = substr($raw, $headerSize);
    $cookies = [];
    foreach (preg_split("/\r\n|\n|\r/", $headers) as $line) {
        if (stripos($line, 'Set-Cookie:') === 0) {
            $cookies[] = trim(substr($line, strlen('Set-Cookie:')));
        }
    }
    return ['status' => $status, 'body' => $body, 'cookies' => $cookies];
}

function kar_google_send_cookies(array $cookieLines): void {
    foreach ($cookieLines as $line) {
        if ($line !== '') {
            header('Set-Cookie: ' . $line, false);
        }
    }
}

function kar_google_continue_on_site(string $destination): void {
    if ($destination === '' || $destination[0] !== '/' || str_starts_with($destination, '//') || str_contains($destination, '://')) {
        $destination = '/';
    }
    $safe = htmlspecialchars($destination, ENT_QUOTES | ENT_SUBSTITUTE, 'UTF-8');
    $json = json_encode($destination, JSON_UNESCAPED_SLASHES | JSON_HEX_TAG | JSON_HEX_AMP | JSON_HEX_APOS);
    http_response_code(200);
    header('Content-Type: text/html; charset=utf-8');
    echo '<!doctype html><html lang="en"><head><meta charset="utf-8">';
    echo '<meta http-equiv="refresh" content="0;url=' . $safe . '">';
    echo '<title>Continuing…</title></head><body>';
    echo '<p>Continuing your KARSTATION subscription… <a href="' . $safe . '">Continue</a></p>';
    echo '<script>location.replace(' . $json . ');</script>';
    echo '</body></html>';
    exit;
}

function kar_google_signup_welcome_redirect(string $destination, string $email, string $sessionUrl, array $workerCookies, string $notice = 'account-created'): void {
    $payload = kar_google_b64url(json_encode([
        'email' => mb_substr($email, 0, 254),
        'sessionUrl' => $sessionUrl,
    ], JSON_UNESCAPED_SLASHES) ?: '{}');
    $secure = '; Secure';
    $safeNotice = preg_replace('/[^a-z-]/', '', $notice) ?: 'account-created';
    header('Cache-Control: no-store');
    header('Set-Cookie: karstation-notice=' . $safeNotice . '; Path=/; SameSite=Lax; Max-Age=120' . $secure);
    header('Set-Cookie: karstation-welcome=' . $payload . '; Path=/; SameSite=Lax; Max-Age=120' . $secure);
    $encoded = rawurlencode(mb_substr($email, 0, 254));
    header('Set-Cookie: karstation-pending-signup=' . $encoded . '; Path=/; HttpOnly; SameSite=Lax; Max-Age=7200' . $secure);
    header('Set-Cookie: karstation-google-account=' . $encoded . '; Path=/; HttpOnly; SameSite=Lax; Max-Age=7200' . $secure);
    kar_google_send_cookies($workerCookies);
    kar_google_continue_on_site($destination !== '' ? $destination : '/');
}

function kar_worker_portal_session(array $config, string $proxyBase, string $email): string {
    if ($proxyBase === '' || $email === '') {
        return '';
    }
    $worker = kar_worker_json_post($config, $proxyBase, '/api/subscription/portal', ['email' => $email], [
        'Cookie: karstation-pending-signup=' . rawurlencode($email),
    ]);
    if ($worker['status'] < 200 || $worker['status'] >= 300) {
        return '';
    }
    $data = json_decode($worker['body'], true);
    $sessionUrl = is_array($data) && is_string($data['sessionUrl'] ?? null) ? $data['sessionUrl'] : '';
    return kar_google_vendor_session_allowed($sessionUrl) ? $sessionUrl : '';
}

function kar_google_callback(array $config, string $publicOrigin, string $proxyBase): void {
    if (session_status() !== PHP_SESSION_ACTIVE) {
        session_start();
    }
    if (!empty($_GET['error'])) {
        kar_google_plain_error(400, 'Google did not complete sign-in.');
    }
    $state = (string) ($_GET['state'] ?? '');
    $code = (string) ($_GET['code'] ?? '');
    if ($state === '' || $code === '') {
        kar_google_plain_error(400, 'Google did not complete sign-in.');
    }
    $pending = kar_google_load_pending($config, $state);
    if ($pending === null) {
        kar_google_plain_error(400, 'This Google sign-in attempt has expired. Start again.');
    }
    $nonce = (string) ($pending['nonce'] ?? '');
    $verifier = (string) ($pending['verifier'] ?? '');
    $packedDestination = (string) ($pending['destination'] ?? 'login:/');
    kar_google_clear_pending_cookie();
    if (session_status() === PHP_SESSION_ACTIVE) {
        unset($_SESSION['kar_google_oauth']);
    }

    $verified = kar_google_exchange_and_verify($config, $publicOrigin, $code, $verifier, $nonce);
    if (!$verified['ok']) {
        kar_google_plain_error(502, $verified['error'] ?? 'Google did not accept this sign-in.');
    }
    $email = $verified['email'];
    $name = $verified['name'] ?? $email;
    $auth = kar_google_unpack_state($packedDestination);
    $intent = $auth['intent'];
    $destination = $auth['destination'];
    $workerCookies = [];

    $lookup = kar_lookup_identity_user($config, $email);
    if (!($lookup['configured'] ?? false)) {
        kar_google_plain_error(503, 'Account lookup is not configured.');
    }
    if (!($lookup['available'] ?? false)) {
        kar_google_plain_error(502, 'Account lookup is unavailable.');
    }

    if ($intent === 'signup' && !($lookup['exists'] ?? false)) {
        $password = kar_random_password();
        $created = kar_identity_signup($config, $email, $password, kar_google_split_contact($name));
        $signupAction = kar_google_accept_signup_create($created);
        if ($signupAction === 'conflict') {
            $lookup = kar_lookup_identity_user($config, $email);
        } elseif ($signupAction === 'created') {
            $lookup['exists'] = true;
            $lookup['userId'] = $created['userId'] ?? ($lookup['userId'] ?? '');
            $lookup['isSubscribed'] = false;
        }
        if ($proxyBase !== '') {
            $worker = kar_worker_json_post($config, $proxyBase, '/api/auth/signup', [
                'email' => $email,
                'password' => $password,
            ]);
            if ($worker['status'] >= 200 && $worker['status'] < 300) {
                $workerCookies = $worker['cookies'];
            }
        }
        if (($lookup['exists'] ?? false) !== true) {
            $again = kar_lookup_identity_user($config, $email);
            if (($again['available'] ?? false) === true) {
                $lookup = $again;
            }
        }
    }

    $session = [];
    if ($lookup['exists'] ?? false) {
        $session = kar_identity_session($config, $email);
        if (($session['configured'] ?? false) && !($session['available'] ?? true)) {
            if ($intent === 'signup') {
                $session = ['configured' => true, 'available' => true, 'authenticated' => false];
            } else {
                kar_google_plain_error(502, 'Account sign-in is unavailable.');
            }
        }
    }
    $subscribed = kar_account_is_subscribed($lookup, $session);
    $sessionUrl = '';
    if ($subscribed) {
        $sessionUrl = kar_worker_portal_session($config, $proxyBase, $email);
    }
    $route = kar_google_post_auth_route([
        'intent' => $intent,
        'exists' => ($lookup['exists'] ?? false) === true,
        'subscribed' => $subscribed,
        'sessionUrl' => $sessionUrl,
        'destination' => $destination,
        'email' => $email,
    ]);
    if ($route['kind'] === 'missing') {
        kar_google_plain_error(303, 'account-missing', $route['destination']);
    }
    if ($route['kind'] === 'portal') {
        header('Cache-Control: no-store');
        header('Set-Cookie: karstation-notice=signed-in; Path=/; SameSite=Lax; Max-Age=120; Secure');
        header('Set-Cookie: karstation-pending-signup=' . rawurlencode(mb_substr($email, 0, 254)) . '; Path=/; HttpOnly; SameSite=Lax; Max-Age=7200; Secure');
        header('Set-Cookie: karstation-google-account=' . rawurlencode(mb_substr($email, 0, 254)) . '; Path=/; HttpOnly; SameSite=Lax; Max-Age=7200; Secure');
        kar_google_send_cookies($workerCookies);
        header('Location: ' . $route['destination'], true, 303);
        exit;
    }
    kar_google_signup_welcome_redirect(
        $route['destination'],
        $email,
        $route['sessionUrl'],
        $workerCookies,
        $route['notice'],
    );
}

function kar_google_plain_error(int $status, string $message, string $redirect = '/'): void {
    if ($message === 'account-missing') {
        header('Cache-Control: no-store');
        header('Set-Cookie: karstation-notice=account-missing; Path=/; Secure; SameSite=Lax; Max-Age=120');
        header('Location: ' . kar_google_safe_return($redirect), true, 303);
        exit;
    }
    http_response_code($status);
    header('Content-Type: text/plain; charset=utf-8');
    header('Cache-Control: no-store');
    echo $message . "\n";
    exit;
}