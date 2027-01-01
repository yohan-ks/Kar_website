<?php
declare(strict_types=1);

require __DIR__ . '/../cpanel-upload/api/lib/subscription-complete.php';

$raw = file_get_contents('php://stdin');
$input = json_decode((string) $raw, true);
if (!is_array($input)) {
    fwrite(STDERR, "invalid json\n");
    exit(1);
}
$fn = (string) ($input['fn'] ?? '');
unset($input['fn']);
if ($fn === 'resolveEmail') {
    echo json_encode(kar_subscription_resolve_email(
        is_array($input['body'] ?? null) ? $input['body'] : [],
        is_array($input['owner'] ?? null) ? $input['owner'] : [],
        (string) ($input['cookie'] ?? ''),
    ), JSON_UNESCAPED_SLASHES);
    exit;
}
if ($fn === 'contact') {
    echo json_encode(kar_subscription_contact(
        is_array($input['body'] ?? null) ? $input['body'] : [],
        is_array($input['owner'] ?? null) ? $input['owner'] : [],
        (string) ($input['email'] ?? ''),
    ), JSON_UNESCAPED_SLASHES);
    exit;
}
if ($fn === 'contactFromCookie') {
    $owner = kar_subscription_cookie_profile((string) ($input['cookie'] ?? ''));
    echo json_encode(kar_subscription_contact(
        is_array($input['body'] ?? null) ? $input['body'] : [],
        $owner,
    ), JSON_UNESCAPED_SLASHES);
    exit;
}
if ($fn === 'isGoogle') {
    echo json_encode(kar_subscription_is_google_account(
        is_array($input['body'] ?? null) ? $input['body'] : [],
        (string) ($input['cookie'] ?? ''),
        (string) ($input['email'] ?? ''),
    ));
    exit;
}
if ($fn === 'profileCookie') {
    echo json_encode(kar_subscription_signup_profile_cookie(
        is_array($input['profile'] ?? null) ? $input['profile'] : [],
    ), JSON_UNESCAPED_SLASHES);
    exit;
}
if ($fn === 'checkoutVerified') {
    echo json_encode(kar_subscription_checkout_verified(
        is_array($input['body'] ?? null) ? $input['body'] : [],
        is_array($input['owner'] ?? null) ? $input['owner'] : [],
        (string) ($input['cookie'] ?? ''),
        (string) ($input['email'] ?? ''),
    ));
    exit;
}
if ($fn === 'acceptProvision') {
    echo json_encode(kar_subscription_accept_provision(
        is_array($input['created'] ?? null) ? $input['created'] : [],
        ($input['googleAccount'] ?? false) === true,
    ), JSON_UNESCAPED_SLASHES);
    exit;
}
if ($fn === 'provisionPayload') {
    echo json_encode(kar_subscription_provision_payload(
        is_array($input['details'] ?? null) ? $input['details'] : [],
        (string) ($input['generatedPassword'] ?? ''),
    ), JSON_UNESCAPED_SLASHES);
    exit;
}
if ($fn === 'workerFinalizePayload') {
    echo json_encode(kar_subscription_worker_finalize_payload(
        is_array($input['body'] ?? null) ? $input['body'] : [],
        (string) ($input['email'] ?? ''),
        is_array($input['contact'] ?? null) ? $input['contact'] : [],
        ($input['force'] ?? false) === true,
    ), JSON_UNESCAPED_SLASHES);
    exit;
}
if ($fn === 'workerCreatedEmail') {
    echo json_encode(kar_subscription_worker_created_credentials_email(
        is_array($input['data'] ?? null) ? $input['data'] : [],
    ));
    exit;
}
fwrite(STDERR, "unknown fn\n");
exit(1);
