<?php
declare(strict_types=1);

if (PHP_VERSION_ID >= 70300) {
    session_set_cookie_params([
        'lifetime' => 0,
        'path' => '/',
        'secure' => true,
        'httponly' => true,
        'samesite' => 'Lax',
    ]);
}
session_start();

$configPath = __DIR__ . '/config.php';
if (!is_readable($configPath)) {
    http_response_code(503);
    header('Content-Type: application/json; charset=utf-8');
    echo json_encode(['error' => 'API is not configured.']);
    exit;
}

require_once __DIR__ . '/lib/pricing.php';
require_once __DIR__ . '/lib/recaptcha.php';
require_once __DIR__ . '/lib/identity.php';
require_once __DIR__ . '/lib/payment.php';
require_once __DIR__ . '/lib/google-oauth.php';
require_once __DIR__ . '/lib/subscription-complete.php';

/** @var array<string, string> $CONFIG */
$CONFIG = require $configPath;

$uri = $_SERVER['REQUEST_URI'] ?? '/';
$path = parse_url($uri, PHP_URL_PATH) ?: '/';
$method = $_SERVER['REQUEST_METHOD'] ?? 'GET';
$origin = $CONFIG['PUBLIC_ORIGIN'] ?? '';
$proxy = rtrim($CONFIG['GATEWAY_PROXY_URL'] ?? '', '');

function kar_json(int $status, array $data, array $extraHeaders = []): void {
    http_response_code($status);
    header('Content-Type: application/json; charset=utf-8');
    header('Cache-Control: no-store');
    foreach ($extraHeaders as $name => $value) {
        header($name . ': ' . $value);
    }
    echo json_encode($data, JSON_UNESCAPED_SLASHES);
    exit;
}

function kar_read_json(): ?array {
    $ct = strtolower($_SERVER['HTTP_CONTENT_TYPE'] ?? $_SERVER['CONTENT_TYPE'] ?? '');
    if (!str_starts_with($ct, 'application/json')) {
        return null;
    }
    $raw = file_get_contents('php://input');
    if ($raw === false || $raw === '') {
        return null;
    }
    $data = json_decode($raw, true);
    if (!is_array($data)) {
        return null;
    }
    return $data;
}

function kar_origin_ok(string $publicOrigin): bool {
    $header = $_SERVER['HTTP_ORIGIN'] ?? '';
    if ($header === $publicOrigin) {
        return true;
    }
    $host = parse_url($publicOrigin, PHP_URL_HOST);
    $scheme = parse_url($publicOrigin, PHP_URL_SCHEME);
    if ($host === 'karstation.com' && $header === 'https://www.karstation.com') {
        return true;
    }
    return false;
}

function kar_subscription_forward_complete_return(array $config, string $proxyBase, array $payload, string $cookieHeader): ?array {
    if ($proxyBase === '') {
        return null;
    }
    $extra = [];
    if ($cookieHeader !== '') {
        $extra[] = 'Cookie: ' . $cookieHeader;
    }
    $worker = kar_worker_json_post($config, $proxyBase, '/api/subscription/complete-return', $payload, $extra);
    $status = (int) ($worker['status'] ?? 0);
    $data = json_decode((string) ($worker['body'] ?? ''), true);
    if ($status < 200 || !is_array($data)) {
        return null;
    }
    return ['status' => $status, 'data' => $data];
}

function kar_parse_selection(array $d): ?array {
    $plans = ['Starter', 'Growth', 'Enterprise'];
    if (!in_array($d['plan'] ?? '', $plans, true)) {
        return null;
    }
    $users = $d['users'] ?? null;
    if (!is_int($users) && !ctype_digit((string) $users)) {
        return null;
    }
    $users = (int) $users;
    $country = $d['country'] ?? '';
    $code = is_string($d['code'] ?? null) ? trim($d['code']) : '';
    if ($users < 1 || $users > 10000 || !kar_is_country($country) || strlen($code) > 80) {
        return null;
    }
    return ['plan' => $d['plan'], 'users' => $users, 'country' => $country, 'code' => $code];
}

if ($path === '/api/ping' && $method === 'GET') {
    kar_json(200, ['ok' => true, 'handler' => 'karstation-cpanel-php', 'uri' => $uri]);
}

if ($path === '/api/subscriptions/quote' && $method === 'GET') {
    kar_json(405, [
        'error' => 'This endpoint requires POST (JSON). Opening this URL in the browser only sends GET.',
        'hint' => 'If you see this message as JSON, /api routing and PHP are working.',
    ]);
}

if (($path === '/api/payments/card-setup-return' || $path === '/api/payments/card-setup-return/')
    && ($method === 'GET' || $method === 'HEAD')) {
    $result = kar_handle_card_setup_return($CONFIG, (string) ($_SERVER['QUERY_STRING'] ?? ''));
    $location = $result['redirect'];
    $safe = htmlspecialchars($location, ENT_QUOTES | ENT_SUBSTITUTE, 'UTF-8');
    http_response_code(200);
    header('Content-Type: text/html; charset=utf-8');
    header('Cache-Control: no-store');
    echo '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta http-equiv="refresh" content="0;url='
        . $safe . '"><title>Redirecting…</title><script>window.top.location.replace('
        . json_encode($location) . ');</script></head><body><p>Redirecting after payment… <a href="'
        . $safe . '">Continue</a></p></body></html>';
    exit;
}

if ($path === '/api/config' && $method === 'GET') {
    $pay = ($CONFIG['PAYMENT_SERVICE_URL'] ?? '') !== '' && ($CONFIG['WEBSITE_PAYMENT_KEY'] ?? '') !== '';
    $cap = ($CONFIG['RECAPTCHA_API_KEY'] ?? '') !== '';
    $terms = rtrim($origin, '/') . '/terms/';
    $privacy = rtrim($origin, '/') . '/privacy/';
    kar_json(200, [
        'backendConfigured' => $pay || $proxy !== '',
        'recaptchaConfigured' => $cap,
        'checkoutConfigured' => $pay && $terms && $privacy,
        'paymentConfigured' => $pay,
        'identityConfigured' => ($CONFIG['KAR_LOOKUP_API_KEY'] ?? '') !== '',
        'authConfigured' => $proxy !== '',
        'localDev' => false,
        'translationConfigured' => false,
        'country' => null,
        'termsUrl' => $terms,
        'privacyUrl' => $privacy,
    ]);
}

if ($method === 'POST' && !kar_origin_ok($origin)) {
    kar_json(403, ['error' => 'Request rejected.']);
}

if ($path === '/api/subscription/check-email' && $method === 'POST') {
    $d = kar_read_json();
    $email = strtolower(trim((string) ($d['email'] ?? '')));
    if ($email === '' || !filter_var($email, FILTER_VALIDATE_EMAIL) || strlen($email) > 254) {
        kar_json(400, ['error' => 'Enter a valid email address.']);
    }
    $lookup = kar_lookup_identity_user($CONFIG, $email);
    if (!($lookup['configured'] ?? false)) {
        kar_json(503, ['error' => 'Account lookup is not configured.']);
    }
    if (!($lookup['available'] ?? false)) {
        kar_json(502, ['error' => 'Account lookup is unavailable.']);
    }
    $session = ($lookup['exists'] ?? false) ? kar_identity_session($CONFIG, $email) : [];
    kar_json(200, [
        'email' => $email,
        'exists' => ($lookup['exists'] ?? false) === true,
        'subscribed' => kar_account_is_subscribed($lookup, $session),
    ]);
}

if ($path === '/api/subscriptions/quote' && $method === 'POST') {
    $d = kar_read_json();
    $sel = $d ? kar_parse_selection($d) : null;
    if (!$sel) {
        kar_json(400, ['error' => 'Check the information entered and try again.']);
    }
    try {
        $codeValid = $sel['code'] !== '' && $sel['country'] === 'LK';
        $discountApplied = $codeValid;
        $price = kar_calculate_price($sel['plan'], $sel['users'], $sel['country'], $discountApplied);
        kar_json(200, array_merge([
            'quoteId' => bin2hex(random_bytes(16)),
            'currency' => 'USD',
            'monthlyTotal' => $price['monthlyTotalCents'] / 100,
            'verificationFee' => 0.15,
            'codeValid' => $codeValid,
            'discountApplied' => $discountApplied,
        ], $price));
    } catch (Throwable $e) {
        kar_json(400, ['error' => 'Check the information entered and try again.']);
    }
}

if ($path === '/api/subscriptions/validate-vendor' && $method === 'POST') {
    $pay = ($CONFIG['PAYMENT_SERVICE_URL'] ?? '') !== '' && ($CONFIG['WEBSITE_PAYMENT_KEY'] ?? '') !== '';
    if (!$pay) {
        kar_json(503, ['error' => 'This service is temporarily unavailable.']);
    }
    $d = kar_read_json();
    $email = trim((string) ($d['email'] ?? ''));
    if (!$d || $email === '' || !filter_var($email, FILTER_VALIDATE_EMAIL)) {
        kar_json(400, ['error' => 'Check the information entered and try again.']);
    }
    $verdict = kar_assess_recaptcha($CONFIG, (string) ($d['recaptchaToken'] ?? ''), 'subscription_validate_vendor', $origin);
    if ($verdict === 'unavailable') {
        kar_json(503, ['error' => 'Security verification is currently unavailable. Please try again later.']);
    }
    if ($verdict === 'denied') {
        kar_json(403, ['error' => 'Security verification was unsuccessful. Please try again.']);
    }
    $checked = kar_validate_existing_vendor($CONFIG, $email);
    if (!empty($checked['error'])) {
        kar_json($checked['status'], [
            'error' => $checked['error'],
            'exists' => ($checked['exists'] ?? false) === true,
            'locked' => ($checked['locked'] ?? false) === true,
            'retryAfterSeconds' => (int) ($checked['retryAfterSeconds'] ?? 0),
            'lockStage' => (int) ($checked['lockStage'] ?? 0),
        ]);
    }
    kar_json(200, ['exists' => false, 'locked' => false, 'retryAfterSeconds' => 0, 'lockStage' => 0]);
}

if ($path === '/api/subscriptions/checkout' && $method === 'POST') {
    $pay = ($CONFIG['PAYMENT_SERVICE_URL'] ?? '') !== '' && ($CONFIG['WEBSITE_PAYMENT_KEY'] ?? '') !== '';
    if (!$pay) {
        kar_json(503, ['error' => 'This service is temporarily unavailable.']);
    }
    $d = kar_read_json();
    if (!$d || !is_string($d['quoteId'] ?? null) || strlen($d['quoteId']) > 256) {
        kar_json(400, ['error' => 'Check the information entered and try again.']);
    }
    $sel = kar_parse_selection($d);
    $o = $d['owner'] ?? null;
    if (!$sel || !is_array($o) || ($d['identityConsent'] ?? false) !== true || ($d['termsAccepted'] ?? false) !== true) {
        kar_json(400, ['error' => 'Check the information entered and try again.']);
    }
    $email = trim((string) ($o['email'] ?? ''));
    if ($email === '' || !filter_var($email, FILTER_VALIDATE_EMAIL)) {
        kar_json(400, ['error' => 'Check the information entered and try again.']);
    }
    $verdict = kar_assess_recaptcha($CONFIG, (string) ($d['recaptchaToken'] ?? ''), 'subscription_checkout', $origin);
    if ($verdict === 'unavailable') {
        kar_json(503, ['error' => 'Security verification is currently unavailable. Please try again later.']);
    }
    if ($verdict === 'denied') {
        kar_json(403, ['error' => 'Security verification was unsuccessful. Please try again.']);
    }
    $checked = kar_validate_existing_vendor($CONFIG, $email);
    if (!empty($checked['error'])) {
        kar_json($checked['status'], [
            'error' => $checked['error'],
            'exists' => ($checked['exists'] ?? false) === true,
            'locked' => ($checked['locked'] ?? false) === true,
            'retryAfterSeconds' => (int) ($checked['retryAfterSeconds'] ?? 0),
            'lockStage' => (int) ($checked['lockStage'] ?? 0),
        ]);
    }
    $codeValid = $sel['code'] !== '' && $sel['country'] === 'LK';
    $price = kar_calculate_price($sel['plan'], $sel['users'], $sel['country'], $codeValid);
    $_SESSION['pending_checkout'] = array_merge($sel, [
        'owner' => [
            'firstName' => trim((string) ($o['firstName'] ?? '')),
            'lastName' => trim((string) ($o['lastName'] ?? '')),
            'email' => $email,
            'phone' => trim((string) ($o['phone'] ?? '')),
            'nic' => trim((string) ($o['nic'] ?? '')),
        ],
        'monthlyTotal' => $price['monthlyTotalCents'] / 100,
    ]);
    $cookie = 'karstation-subscription-payment-email=' . rawurlencode($email) . '; Path=/; HttpOnly; SameSite=Lax; Secure';
    kar_json(200, ['nextUrl' => '/account/subscription-payment/'], ['Set-Cookie' => $cookie]);
}

if (($path === '/api/subscription/complete-return' || $path === '/api/subscription/provision') && $method === 'POST') {
    $d = kar_read_json();
    if (!$d) {
        kar_json(400, ['error' => 'Invalid request.']);
    }
    $pending = $_SESSION['pending_checkout'] ?? [];
    $sessionOwner = is_array($pending['owner'] ?? null) ? $pending['owner'] : [];
    $cookieHeader = (string) ($_SERVER['HTTP_COOKIE'] ?? '');
    $cookieProfile = kar_subscription_cookie_profile($cookieHeader);
    $owner = $cookieProfile;
    foreach ($sessionOwner as $key => $value) {
        if (is_string($value) && trim($value) !== '') {
            $owner[$key] = $value;
        }
    }
    $email = kar_subscription_resolve_email($d, $owner, $cookieHeader);
    if ($email === '') {
        kar_json(400, ['error' => 'A valid email is required.']);
    }
    if (!kar_subscription_checkout_verified($d, $owner, $cookieHeader, $email)) {
        kar_json(403, ['error' => 'This checkout session could not be verified.']);
    }
    header('Set-Cookie: ' . kar_subscription_payment_email_cookie($email), false);
    if ($path === '/api/subscription/complete-return' && ($d['payment'] ?? '') !== 'success') {
        kar_json(400, ['error' => 'Payment was not confirmed.']);
    }
    $contact = kar_subscription_contact($d, $owner, $email);
    $firstName = $contact['firstName'];
    $lastName = $contact['lastName'];
    if ($firstName === '' || $lastName === '') {
        $forwarded = kar_subscription_forward_complete_return($CONFIG, $proxy, array_merge($d, [
            'payment' => 'success',
            'email' => $email,
        ]), $cookieHeader);
        if (is_array($forwarded)) {
            kar_json((int) $forwarded['status'], $forwarded['data']);
        }
        kar_json(400, ['error' => 'Contact name is required.']);
    }
    $googleAccount = kar_subscription_is_google_account($d, $cookieHeader, $email);
    header('Set-Cookie: ' . kar_subscription_google_account_cookie($email, $googleAccount), false);
    if (!$googleAccount) {
        $forwarded = kar_subscription_forward_complete_return(
            $CONFIG,
            $proxy,
            kar_subscription_worker_finalize_payload($d, $email, $contact, true),
            $cookieHeader,
        );
        if (is_array($forwarded) && kar_subscription_worker_created_credentials_email($forwarded['data'] ?? [])) {
            kar_json((int) $forwarded['status'], $forwarded['data']);
        }
    }
    $details = [
        'email' => $email,
        'firstName' => $firstName,
        'lastName' => $lastName,
        'company' => trim((string) ($d['company'] ?? ($firstName . ' ' . $lastName))),
        'businessType' => trim((string) ($d['businessType'] ?? '')),
        'businessAddress' => trim((string) ($d['businessAddress'] ?? '')),
        'city' => trim((string) ($d['city'] ?? '')),
        'phone' => trim((string) ($d['phone'] ?? $owner['phone'] ?? '')),
        'country' => trim((string) ($d['country'] ?? '')),
        'googleAccount' => $googleAccount,
    ];
    $provision = kar_provision_website_subscription($CONFIG, $details);
    $sessionUrl = '';
    if (($provision['ok'] ?? false) === true && $googleAccount) {
        $sessionUrl = kar_worker_portal_session($CONFIG, $proxy, $email);
    }
    if (!($provision['ok'] ?? false)) {
        if ($path === '/api/subscription/complete-return') {
            kar_json(200, [
                'paymentAccepted' => true,
                'googleSignIn' => $googleAccount,
                'credentialsEmailed' => false,
                'provisioned' => false,
                'vendorId' => '',
                'email' => $email,
                'sessionUrl' => '',
                'provisionError' => $provision['error'] ?? 'Vendor provisioning failed.',
            ]);
        }
        kar_json(502, ['error' => $provision['error'] ?? 'Vendor provisioning failed.']);
    }
    kar_json(200, [
        'paymentAccepted' => true,
        'googleSignIn' => $googleAccount,
        'credentialsEmailed' => $googleAccount ? false : (($provision['credentialsEmailed'] ?? false) === true),
        'provisioned' => ($provision['provisioned'] ?? false) === true,
        'alreadyProvisioned' => false,
        'vendorId' => $provision['vendorId'] ?? '',
        'email' => $email,
        'sessionUrl' => $sessionUrl,
        'provisionError' => '',
    ]);
}

if ($path === '/api/subscriptions/payment-start' && $method === 'POST') {
    $pending = $_SESSION['pending_checkout'] ?? null;
    $cookieEmail = kar_subscription_cookie_email((string) ($_SERVER['HTTP_COOKIE'] ?? ''), 'karstation-subscription-payment-email');
    if (!is_array($pending) || strtolower($pending['owner']['email'] ?? '') !== strtolower($cookieEmail)) {
        kar_json(403, ['error' => 'This checkout session could not be verified.']);
    }
    try {
        $paymentPageUrl = kar_start_subscription_checkout($CONFIG, $pending);
        kar_json(200, ['paymentPageUrl' => $paymentPageUrl]);
    } catch (Throwable $e) {
        kar_json(502, ['error' => $e->getMessage()]);
    }
}

function kar_proxy_gateway(string $proxyBase, string $publicOrigin, string $path, string $method, ?string $prefetchedBody = null, array $extraCookies = []): void {
    $target = rtrim($proxyBase, '/') . $path;
    if (($qs = $_SERVER['QUERY_STRING'] ?? '') !== '') {
        $target .= '?' . $qs;
    }
    $host = parse_url($publicOrigin, PHP_URL_HOST) ?: '';
    $scheme = parse_url($publicOrigin, PHP_URL_SCHEME) ?: 'https';
    $reqHeaders = [];
    $accept = $_SERVER['HTTP_ACCEPT'] ?? '';
    if ($accept !== '') {
        $reqHeaders[] = 'Accept: ' . $accept;
    }
    if ($host !== '') {
        $reqHeaders[] = 'X-Forwarded-Host: ' . $host;
        $reqHeaders[] = 'X-Forwarded-Proto: ' . $scheme;
        $reqHeaders[] = 'X-Google-Callback-Origin: ' . rtrim($publicOrigin, '/') . '/api/auth/google/callback';
    }
    $proxyOrigin = rtrim($proxyBase, '/');
    $reqHeaders[] = 'Origin: ' . $proxyOrigin;
    $ct = $_SERVER['HTTP_CONTENT_TYPE'] ?? $_SERVER['CONTENT_TYPE'] ?? '';
    if ($ct !== '') {
        $reqHeaders[] = 'Content-Type: ' . $ct;
    }
    if (!empty($_SERVER['HTTP_COOKIE'])) {
        $reqHeaders[] = 'Cookie: ' . $_SERVER['HTTP_COOKIE'];
    }
    $body = $prefetchedBody;
    if ($body === null && in_array($method, ['POST', 'PUT', 'PATCH', 'DELETE'], true)) {
        $body = file_get_contents('php://input');
    }
    $ch = curl_init($target);
    curl_setopt_array($ch, [
        CURLOPT_CUSTOMREQUEST => $method,
        CURLOPT_HTTPHEADER => $reqHeaders,
        CURLOPT_RETURNTRANSFER => true,
        CURLOPT_FOLLOWLOCATION => false,
        CURLOPT_TIMEOUT => 60,
        CURLOPT_HEADER => true,
    ]);
    if ($body !== null && $body !== '') {
        curl_setopt($ch, CURLOPT_POSTFIELDS, $body);
    }
    $raw = curl_exec($ch);
    $code = (int) curl_getinfo($ch, CURLINFO_HTTP_CODE);
    $headerSize = (int) curl_getinfo($ch, CURLINFO_HEADER_SIZE);
    $err = curl_error($ch);
    curl_close($ch);
    if ($raw === false || $code < 100) {
        kar_json(502, ['error' => 'The service is currently unavailable.']);
    }
    $rawHeaders = substr($raw, 0, $headerSize);
    $body = substr($raw, $headerSize);
    http_response_code($code);
    header('Cache-Control: no-store');
    $contentType = '';
    $siteBase = rtrim($publicOrigin, '/');
    $workerCallback = 'https://karstation-website.karstation-site.workers.dev/api/auth/google/callback';
    $siteCallback = $siteBase . '/api/auth/google/callback';
    foreach (preg_split("/\r\n|\n|\r/", $rawHeaders) as $line) {
        if (!str_contains($line, ':')) {
            continue;
        }
        [$name, $value] = explode(':', $line, 2);
        $name = trim($name);
        $value = trim($value);
        $lower = strtolower($name);
        if ($lower === 'transfer-encoding' || $lower === 'connection' || $lower === 'content-length') {
            continue;
        }
        if ($lower === 'location') {
            $value = str_replace($workerCallback, $siteCallback, $value);
            $encodedWorker = rawurlencode($workerCallback);
            $encodedSite = rawurlencode($siteCallback);
            $value = str_replace('redirect_uri=' . $encodedWorker, 'redirect_uri=' . $encodedSite, $value);
        }
        if ($lower === 'content-type') {
            $contentType = $value;
        }
        header($name . ': ' . $value, $lower !== 'set-cookie');
    }
    if ($contentType === '') {
        header('Content-Type: application/json; charset=utf-8');
    }
    foreach ($extraCookies as $cookie) {
        if (is_string($cookie) && $cookie !== '') {
            header('Set-Cookie: ' . $cookie, false);
        }
    }
    echo $body;
    exit;
}

if ($proxy !== '' && $method === 'POST' && in_array($path, [
    '/api/payments/start',
    '/api/payments/subscription-start',
    '/api/subscription/checkout-profile',
], true)) {
    $raw = (string) file_get_contents('php://input');
    $payload = json_decode($raw, true);
    $email = is_array($payload) ? strtolower(trim((string) ($payload['email'] ?? ''))) : '';
    $extra = [];
    if (kar_subscription_valid_email($email)) {
        $extra[] = kar_subscription_payment_email_cookie($email);
        $extra[] = 'karstation-pending-signup=' . rawurlencode($email) . '; Path=/; HttpOnly; SameSite=Lax; Max-Age=7200; Secure';
        if (is_array($payload)) {
            $extra[] = kar_subscription_signup_profile_cookie($payload);
        }
    }
    kar_proxy_gateway($proxy, $origin, $path, $method, $raw, $extra);
}

if (kar_google_configured($CONFIG) && $method === 'GET') {
    if ($path === '/api/auth/google') {
        kar_google_begin($CONFIG, $origin);
    }
    if ($path === '/api/auth/google/callback') {
        kar_google_callback($CONFIG, $origin, $proxy);
    }
}

if ($proxy !== '') {
    kar_proxy_gateway($proxy, $origin, $path, $method);
}

kar_json(404, ['error' => 'Not found.']);