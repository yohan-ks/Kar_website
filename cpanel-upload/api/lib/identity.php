<?php
declare(strict_types=1);

function kar_identity_endpoint(array $config, string $path): string {
    $host = trim($config['IDENTITY_LOOKUP_HOST'] ?? '');
    $port = (int) ($config['IDENTITY_LOOKUP_PORT'] ?? '443');
    if ($host === '' || $port < 1 || $port > 65535) {
        return '';
    }
    if (!preg_match('/^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?(\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)+$/i', $host)) {
        return '';
    }
    if ($path === '' || $path[0] !== '/') {
        return '';
    }
    return 'https://' . $host . ':' . $port . $path;
}

/** @return array{configured:bool,available?:bool,status?:int,data?:array<string,mixed>} */
function kar_identity_post(array $config, string $path, array $body): array {
    $endpoint = kar_identity_endpoint($config, $path);
    $apiKey = trim($config['KAR_LOOKUP_API_KEY'] ?? '');
    if ($endpoint === '' || $apiKey === '') {
        return ['configured' => false];
    }
    $ch = curl_init($endpoint);
    curl_setopt_array($ch, [
        CURLOPT_POST => true,
        CURLOPT_POSTFIELDS => json_encode($body),
        CURLOPT_HTTPHEADER => [
            'Accept: application/json',
            'Content-Type: application/json',
            'X-Api-Key: ' . $apiKey,
        ],
        CURLOPT_RETURNTRANSFER => true,
        CURLOPT_TIMEOUT => 30,
        CURLOPT_FOLLOWLOCATION => false,
    ]);
    $raw = curl_exec($ch);
    $status = (int) curl_getinfo($ch, CURLINFO_HTTP_CODE);
    curl_close($ch);
    if ($raw === false) {
        return ['configured' => true, 'available' => false, 'status' => 0, 'data' => []];
    }
    $data = json_decode((string) $raw, true);
    return [
        'configured' => true,
        'available' => true,
        'status' => $status,
        'data' => is_array($data) ? $data : [],
    ];
}

function kar_identity_pick_user_id(?array $user): string {
    if (!is_array($user)) {
        return '';
    }
    foreach (['userId', 'id', 'vendorId'] as $key) {
        $value = $user[$key] ?? null;
        if (is_string($value) && $value !== '' && strlen($value) <= 64) {
            return $value;
        }
    }
    return '';
}

function kar_read_is_subscribed(mixed $user, mixed $payload = null): ?bool {
    $candidates = [];
    if (is_array($user) && array_key_exists('isSubscribed', $user)) {
        $candidates[] = $user['isSubscribed'];
    }
    if (is_array($payload) && array_key_exists('isSubscribed', $payload)) {
        $candidates[] = $payload['isSubscribed'];
    }
    if (is_array($user) && array_key_exists('subscribed', $user)) {
        $candidates[] = $user['subscribed'];
    }
    foreach ($candidates as $value) {
        if ($value === true || $value === 1 || $value === '1') {
            return true;
        }
        if ($value === false || $value === 0 || $value === '0') {
            return false;
        }
    }
    return null;
}

function kar_usable_identity_token(mixed $value): bool {
    return is_string($value) && strlen($value) >= 8 && strlen($value) <= 8192 && !preg_match('/[\x00-\x20#]/', $value);
}

/** @return array{accessToken:string,refreshToken:string} */
function kar_identity_tokens_from_payload(mixed $data): array {
    if (!is_array($data)) {
        return ['accessToken' => '', 'refreshToken' => ''];
    }
    $bags = [$data];
    if (is_array($data['tokens'] ?? null)) {
        $bags[] = $data['tokens'];
    }
    if (is_array($data['data'] ?? null)) {
        $bags[] = $data['data'];
        if (is_array($data['data']['tokens'] ?? null)) {
            $bags[] = $data['data']['tokens'];
        }
    }
    foreach ($bags as $bag) {
        $access = $bag['accessToken'] ?? $bag['access_token'] ?? '';
        $refresh = $bag['refreshToken'] ?? $bag['refresh_token'] ?? '';
        if (kar_usable_identity_token($access) && kar_usable_identity_token($refresh)) {
            return ['accessToken' => $access, 'refreshToken' => $refresh];
        }
    }
    return ['accessToken' => '', 'refreshToken' => ''];
}

function kar_lookup_registered_vendor(array $config, string $email): array {
    $path = $config['IDENTITY_LOOKUP_PATH'] ?? '/api/v1/identity-service/public/users/lookup';
    $result = kar_identity_post($config, $path, ['email' => $email, 'includeUser' => true]);
    if (!($result['configured'] ?? false)) {
        return ['configured' => false];
    }
    if (!($result['available'] ?? false)) {
        return ['configured' => true, 'available' => false];
    }
    $status = (int) ($result['status'] ?? 0);
    if ($status < 200 || $status >= 300) {
        return ['configured' => true, 'available' => false, 'status' => $status];
    }
    $data = $result['data'] ?? [];
    $user = is_array($data['user'] ?? null) ? $data['user'] : null;
    $exists = ($data['exists'] ?? false) === true || kar_identity_pick_user_id($user) !== '';
    $userType = strtoupper(trim((string) (($user['userType'] ?? $user['user_type'] ?? ''))));
    return [
        'configured' => true,
        'available' => true,
        'exists' => $exists && $userType === 'VENDOR',
    ];
}

function kar_lookup_identity_user(array $config, string $email): array {
    $path = $config['IDENTITY_LOOKUP_PATH'] ?? '/api/v1/identity-service/public/users/lookup';
    $result = kar_identity_post($config, $path, ['email' => $email, 'includeUser' => true]);
    if (!($result['configured'] ?? false)) {
        return ['configured' => false];
    }
    if (!($result['available'] ?? false)) {
        return ['configured' => true, 'available' => false];
    }
    $status = (int) ($result['status'] ?? 0);
    if ($status === 404) {
        return ['configured' => true, 'available' => true, 'exists' => false, 'userId' => ''];
    }
    if ($status < 200 || $status >= 300) {
        return ['configured' => true, 'available' => false, 'status' => $status];
    }
    $data = $result['data'] ?? [];
    $user = is_array($data['user'] ?? null) ? $data['user'] : $data;
    $exists = ($data['exists'] ?? false) === true || kar_identity_pick_user_id(is_array($user) ? $user : null) !== '';
    return [
        'configured' => true,
        'available' => true,
        'exists' => $exists,
        'userId' => kar_identity_pick_user_id(is_array($user) ? $user : null),
        'isSubscribed' => kar_read_is_subscribed(is_array($user) ? $user : null, $data),
    ];
}

function kar_identity_session(array $config, string $email): array {
    $path = $config['IDENTITY_SESSION_PATH'] ?? '/api/v1/identity-service/public/auth/session';
    if (trim($config['SESSION_APP_ORIGIN'] ?? '') === '') {
        return ['configured' => false];
    }
    $result = kar_identity_post($config, $path, ['email' => $email]);
    if (!($result['configured'] ?? false)) {
        return ['configured' => false];
    }
    if (!($result['available'] ?? false)) {
        return ['configured' => true, 'available' => false];
    }
    $status = (int) ($result['status'] ?? 0);
    if ($status >= 300 && $status < 400) {
        return ['configured' => true, 'available' => false, 'status' => $status];
    }
    $data = is_array($result['data'] ?? null) ? $result['data'] : [];
    if ($status < 200 || $status >= 300 || ($data['authenticated'] ?? false) !== true) {
        return ['configured' => true, 'available' => true, 'authenticated' => false];
    }
    $tokens = kar_identity_tokens_from_payload($data);
    $user = is_array($data['user'] ?? null) ? $data['user'] : ($data['data']['user'] ?? null);
    if (!kar_usable_identity_token($tokens['accessToken']) || !kar_usable_identity_token($tokens['refreshToken'])) {
        return [
            'configured' => true,
            'available' => true,
            'authenticated' => false,
            'isSubscribed' => kar_read_is_subscribed(is_array($user) ? $user : null, $data),
        ];
    }
    return [
        'configured' => true,
        'available' => true,
        'authenticated' => true,
        'accessToken' => $tokens['accessToken'],
        'refreshToken' => $tokens['refreshToken'],
        'isSubscribed' => kar_read_is_subscribed(is_array($user) ? $user : null, $data),
    ];
}

function kar_account_is_subscribed(array $lookup, array $session = []): bool {
    if (($lookup['isSubscribed'] ?? null) === true || ($session['isSubscribed'] ?? null) === true) {
        return true;
    }
    return false;
}

function kar_identity_signup(array $config, string $email, string $password, array $profile = []): array {
    $path = $config['IDENTITY_SIGNUP_PATH'] ?? '/api/v1/identity-service/public/auth/sign-up';
    $payload = [
        'email' => $email,
        'password' => $password,
        'userType' => 'VENDOR',
    ];
    foreach (['firstName', 'lastName', 'company', 'businessType', 'phone', 'country'] as $field) {
        $value = trim((string) ($profile[$field] ?? ''));
        if ($value !== '') {
            $payload[$field] = $value;
        }
    }
    $result = kar_identity_post($config, $path, $payload);
    if (!($result['configured'] ?? false)) {
        return ['configured' => false];
    }
    $status = (int) ($result['status'] ?? 0);
    if ($status === 409) {
        return ['configured' => true, 'available' => true, 'conflict' => true];
    }
    if (!($result['available'] ?? false) || $status < 200 || $status >= 300) {
        return ['configured' => true, 'available' => false, 'created' => false, 'status' => $status];
    }
    $data = $result['data'] ?? [];
    $user = is_array($data['user'] ?? null) ? $data['user'] : $data;
    $userId = kar_identity_pick_user_id(is_array($user) ? $user : null);
    return [
        'configured' => true,
        'available' => true,
        'created' => ($data['created'] ?? false) === true || $userId !== '',
        'userId' => $userId,
    ];
}

function kar_random_password(): string {
    $sets = ['abcdefghijkmnopqrstuvwxyz', 'ABCDEFGHJKLMNPQRSTUVWXYZ', '23456789', '!@#$%^&*-_=+'];
    $chars = [];
    foreach ($sets as $set) {
        $chars[] = $set[random_int(0, strlen($set) - 1)];
    }
    $all = implode('', $sets);
    while (count($chars) < 24) {
        $chars[] = $all[random_int(0, strlen($all) - 1)];
    }
    for ($i = count($chars) - 1; $i > 0; $i--) {
        $j = random_int(0, $i);
        [$chars[$i], $chars[$j]] = [$chars[$j], $chars[$i]];
    }
    return implode('', $chars);
}

function kar_provision_website_subscription(array $config, array $details): array {
    require_once __DIR__ . '/subscription-complete.php';
    $path = $config['IDENTITY_WEBSITE_SUBSCRIPTION_PROVISION_PATH']
        ?? '/api/v1/identity-service/public/auth/website-subscription-provision';
    $googleAccount = ($details['googleAccount'] ?? false) === true;
    $password = '';
    if (!$googleAccount) {
        $password = kar_subscription_usable_password((string) ($details['password'] ?? ''));
        if ($password === '') {
            $password = kar_random_password();
        }
    }
    $payload = kar_subscription_provision_payload($details, $password);
    $result = kar_identity_post($config, $path, $payload);
    if (!($result['configured'] ?? false)) {
        return ['ok' => false, 'error' => 'Identity is not configured.'];
    }
    $status = (int) ($result['status'] ?? 0);
    $data = is_array($result['data'] ?? null) ? $result['data'] : [];
    if ($status < 200 || $status >= 300) {
        $message = is_string($data['message'] ?? null) ? trim($data['message']) : '';
        return ['ok' => false, 'error' => $message !== '' ? $message : 'Vendor account could not be created.'];
    }
    $accepted = kar_subscription_accept_provision($data, $googleAccount);
    if (!($accepted['ok'] ?? false)) {
        return [
            'ok' => false,
            'error' => $accepted['error'] ?? 'Vendor account could not be created.',
        ];
    }
    return [
        'ok' => true,
        'googleSignIn' => $googleAccount,
        'credentialsEmailed' => ($accepted['credentialsEmailed'] ?? false) === true,
        'provisioned' => ($accepted['provisioned'] ?? false) === true || ($data['provisioned'] ?? false) === true,
        'vendorId' => $accepted['vendorId'] ?? '',
        'userId' => $accepted['userId'] ?? '',
        'username' => is_string($data['username'] ?? null) ? $data['username'] : '',
    ];
}

function kar_resolve_checkout_vendor_id(array $config, string $email): string {
    $configured = trim($config['SUBSCRIPTION_CHECKOUT_VENDOR_ID'] ?? '');
    try {
        $lookup = kar_lookup_identity_user($config, $email);
        $userId = trim((string) ($lookup['userId'] ?? ''));
        if ($userId !== '' && strlen($userId) <= 64) {
            return $userId;
        }
        if (($lookup['available'] ?? false) && !($lookup['exists'] ?? false)) {
            $created = kar_identity_signup($config, $email, kar_random_password());
            if ($created['conflict'] ?? false) {
                $lookup = kar_lookup_identity_user($config, $email);
                $userId = trim((string) ($lookup['userId'] ?? ''));
                if ($userId !== '') {
                    return $userId;
                }
            }
            $userId = trim((string) ($created['userId'] ?? ''));
            if ($userId !== '' && strlen($userId) <= 64) {
                return $userId;
            }
        }
    } catch (Throwable $e) {
        // Fall through to the configured vendor id.
    }
    if ($configured !== '' && strlen($configured) <= 64) {
        return $configured;
    }
    return '';
}
