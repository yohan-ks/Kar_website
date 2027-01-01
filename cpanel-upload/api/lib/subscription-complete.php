<?php
declare(strict_types=1);

function kar_subscription_valid_email(string $email): bool {
    $email = strtolower(trim($email));
    return $email !== '' && preg_match('/^[^\s@]{1,64}@[^\s@]{1,190}$/', $email) === 1;
}

function kar_subscription_b64url_decode(string $value): string {
    $b64 = strtr($value, '-_', '+/');
    $pad = strlen($b64) % 4;
    if ($pad > 0) {
        $b64 .= str_repeat('=', 4 - $pad);
    }
    $decoded = base64_decode($b64, true);
    return $decoded === false ? '' : $decoded;
}

function kar_subscription_cookie_profile(string $cookieHeader): array {
    if ($cookieHeader === '') {
        return [];
    }
    if (!preg_match('/(?:^|;\s*)karstation-signup-profile=([^;]+)/', $cookieHeader, $match)) {
        return [];
    }
    $raw = kar_subscription_b64url_decode(rawurldecode($match[1]));
    if ($raw === '') {
        return [];
    }
    $data = json_decode($raw, true);
    return is_array($data) ? $data : [];
}

function kar_subscription_cookie_email(string $cookieHeader, string $name): string {
    if ($cookieHeader === '' || $name === '') {
        return '';
    }
    if (!preg_match_all('/(?:^|;\s*)' . preg_quote($name, '/') . '=([^;]+)/', $cookieHeader, $matches)) {
        return '';
    }
    for ($i = count($matches[1]) - 1; $i >= 0; $i--) {
        $email = strtolower(trim(rawurldecode((string) $matches[1][$i])));
        if (kar_subscription_valid_email($email)) {
            return $email;
        }
    }
    return '';
}

function kar_subscription_cookie_flag(string $cookieHeader, string $name): bool {
    if ($cookieHeader === '' || $name === '') {
        return false;
    }
    return preg_match('/(?:^|;\s*)' . preg_quote($name, '/') . '=1(?:;|$)/', $cookieHeader) === 1;
}

function kar_subscription_is_google_account(array $body, string $cookieHeader = '', string $email = ''): bool {
    $email = strtolower(trim($email));
    $cookieEmail = kar_subscription_cookie_email($cookieHeader, 'karstation-google-account');
    if ($email !== '' && $cookieEmail !== '' && $cookieEmail === $email) {
        return true;
    }
    if (kar_subscription_cookie_flag($cookieHeader, 'karstation-google-account')) {
        return false;
    }
    if (($body['googleAccount'] ?? false) === true) {
        return true;
    }
    return strtolower(trim((string) ($body['authProvider'] ?? ''))) === 'google';
}

function kar_subscription_google_account_cookie(string $email = '', bool $googleAccount = false): string {
    if ($googleAccount && kar_subscription_valid_email($email)) {
        return 'karstation-google-account=' . rawurlencode($email) . '; Path=/; HttpOnly; SameSite=Lax; Max-Age=7200; Secure';
    }
    return 'karstation-google-account=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0; Secure';
}

function kar_subscription_payment_email_cookie(string $email): string {
    return 'karstation-subscription-payment-email=' . rawurlencode($email) . '; Path=/; HttpOnly; SameSite=Lax; Max-Age=7200; Secure';
}

function kar_subscription_signup_profile_cookie(array $profile): string {
    $safe = [
        'email' => strtolower(trim((string) ($profile['email'] ?? ''))),
        'firstName' => trim((string) ($profile['firstName'] ?? '')),
        'lastName' => trim((string) ($profile['lastName'] ?? '')),
        'contactName' => trim((string) ($profile['contactName'] ?? '')),
        'company' => trim((string) ($profile['company'] ?? '')),
        'businessType' => trim((string) ($profile['businessType'] ?? '')),
        'phone' => trim((string) ($profile['phone'] ?? '')),
        'country' => trim((string) ($profile['country'] ?? '')),
    ];
    $json = json_encode($safe, JSON_UNESCAPED_SLASHES) ?: '{}';
    $encoded = rtrim(strtr(base64_encode($json), '+/', '-_'), '=');
    return 'karstation-signup-profile=' . $encoded . '; Path=/; HttpOnly; SameSite=Lax; Max-Age=7200; Secure';
}

function kar_subscription_checkout_verified(array $body, array $owner, string $cookieHeader, string $email): bool {
    $email = strtolower(trim($email));
    if (!kar_subscription_valid_email($email)) {
        return false;
    }
    $cookieEmail = kar_subscription_cookie_email($cookieHeader, 'karstation-subscription-payment-email');
    if ($cookieEmail === '' || $cookieEmail === $email) {
        return true;
    }
    $bodyEmail = strtolower(trim((string) ($body['email'] ?? '')));
    if ($bodyEmail === $email) {
        return true;
    }
    $ownerEmail = strtolower(trim((string) ($owner['email'] ?? '')));
    return $ownerEmail === $email;
}

function kar_subscription_resolve_email(array $body, array $owner, string $cookieHeader): string {
    $candidates = [
        $body['email'] ?? '',
        $owner['email'] ?? '',
        kar_subscription_cookie_email($cookieHeader, 'karstation-subscription-payment-email'),
        kar_subscription_cookie_email($cookieHeader, 'karstation-pending-signup'),
    ];
    foreach ($candidates as $value) {
        $email = strtolower(trim((string) $value));
        if (kar_subscription_valid_email($email)) {
            return $email;
        }
    }
    return '';
}

/** @return array{firstName:string,lastName:string} */
function kar_subscription_names_from_email(string $email): array {
    $local = strtolower(trim(explode('@', $email, 2)[0] ?? ''));
    $local = trim((string) preg_replace('/[0-9._+-]+/', ' ', $local));
    if ($local === '') {
        $local = 'Vendor';
    }
    $parts = preg_split('/\s+/', $local, 2) ?: [];
    $first = ucfirst((string) ($parts[0] ?? 'Vendor'));
    $last = ucfirst((string) ($parts[1] ?? $first));
    return [
        'firstName' => mb_substr($first, 0, 80),
        'lastName' => mb_substr($last, 0, 80),
    ];
}

/** @return array{firstName:string,lastName:string} */
function kar_subscription_contact(array $body, array $owner, string $email = ''): array {
    $first = trim((string) ($body['firstName'] ?? $owner['firstName'] ?? ''));
    $last = trim((string) ($body['lastName'] ?? $owner['lastName'] ?? ''));
    if ($first !== '' && $last !== '') {
        return ['firstName' => mb_substr($first, 0, 80), 'lastName' => mb_substr($last, 0, 80)];
    }
    $contact = trim((string) ($body['contactName'] ?? $owner['contactName'] ?? ''));
    if ($contact !== '') {
        $parts = preg_split('/\s+/u', $contact, 2) ?: [];
        if ($first === '') {
            $first = (string) ($parts[0] ?? '');
        }
        if ($last === '') {
            $last = (string) ($parts[1] ?? '');
        }
    }
    if ($last === '' && $first !== '') {
        $last = $first;
    }
    if (($first === '' || $last === '') && kar_subscription_valid_email($email)) {
        $generated = kar_subscription_names_from_email($email);
        if ($first === '') {
            $first = $generated['firstName'];
        }
        if ($last === '') {
            $last = $generated['lastName'];
        }
    }
    return ['firstName' => mb_substr($first, 0, 80), 'lastName' => mb_substr($last, 0, 80)];
}

/** @param array<string, mixed> $created */
function kar_subscription_accept_provision(array $created, bool $googleAccount): array {
    $vendorId = is_string($created['vendorId'] ?? null) ? $created['vendorId'] : '';
    $userId = is_string($created['userId'] ?? null) ? $created['userId'] : '';
    $provisioned = ($created['provisioned'] ?? false) === true || $vendorId !== '' || $userId !== '';
    $credentialsEmailed = ($created['credentialsEmailed'] ?? false) === true;
    if ($googleAccount) {
        if (!$provisioned && ($created['ok'] ?? false) !== true) {
            return [
                'ok' => false,
                'error' => is_string($created['error'] ?? null) ? $created['error'] : 'Vendor account could not be created.',
            ];
        }
        return [
            'ok' => true,
            'googleSignIn' => true,
            'credentialsEmailed' => false,
            'provisioned' => true,
            'vendorId' => $vendorId,
            'userId' => $userId,
        ];
    }
    if (!$credentialsEmailed) {
        return [
            'ok' => false,
            'error' => 'Vendor login credentials were not emailed.',
        ];
    }
    if ($vendorId === '' && $userId === '') {
        return [
            'ok' => false,
            'error' => 'Vendor registration request was not created.',
        ];
    }
    return [
        'ok' => true,
        'googleSignIn' => false,
        'credentialsEmailed' => true,
        'provisioned' => ($created['provisioned'] ?? false) === true,
        'vendorId' => $vendorId,
        'userId' => $userId,
    ];
}

function kar_subscription_usable_password(string $password): string {
    return (strlen($password) >= 15 && strlen($password) <= 72) ? $password : '';
}

/** @param array<string, mixed> $details */
function kar_subscription_provision_payload(array $details, string $generatedPassword = ''): array {
    $googleAccount = ($details['googleAccount'] ?? false) === true;
    $payload = [
        'email' => (string) ($details['email'] ?? ''),
        'firstName' => (string) ($details['firstName'] ?? ''),
        'lastName' => (string) ($details['lastName'] ?? ''),
        'company' => (string) ($details['company'] ?? ''),
        'businessType' => (string) ($details['businessType'] ?? ''),
        'businessAddress' => (string) ($details['businessAddress'] ?? ''),
        'city' => (string) ($details['city'] ?? ''),
        'phone' => (string) ($details['phone'] ?? ''),
        'country' => (string) ($details['country'] ?? ''),
        'afterPayment' => true,
    ];
    if ($googleAccount) {
        $payload['googleAccount'] = true;
        $payload['authProvider'] = 'google';
        $payload['skipCredentialsEmail'] = true;
        return $payload;
    }
    $password = kar_subscription_usable_password((string) ($details['password'] ?? ''));
    if ($password === '') {
        $password = kar_subscription_usable_password($generatedPassword);
    }
    if ($password !== '') {
        $payload['password'] = $password;
    }
    return $payload;
}

/** @param array<string, mixed> $body */
function kar_subscription_worker_finalize_payload(array $body, string $email, array $contact, bool $force = true): array {
    $payload = $body;
    unset($payload['googleAccount'], $payload['authProvider'], $payload['skipCredentialsEmail']);
    $payload['payment'] = 'success';
    $payload['email'] = strtolower(trim($email));
    $payload['firstName'] = (string) ($contact['firstName'] ?? '');
    $payload['lastName'] = (string) ($contact['lastName'] ?? '');
    if ($force) {
        $payload['force'] = true;
    } else {
        unset($payload['force']);
    }
    return $payload;
}

/** @param array<string, mixed> $data */
function kar_subscription_worker_created_credentials_email(array $data): bool {
    if (($data['googleSignIn'] ?? false) === true) {
        return false;
    }
    if (($data['alreadyProvisioned'] ?? false) === true) {
        return false;
    }
    return ($data['credentialsEmailed'] ?? false) === true;
}
