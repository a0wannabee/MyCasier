<?php

return [
    'base_url' => env('RUST_ENGINE_URL', 'http://127.0.0.1:8081'),
    'internal_token' => env('RUST_INTERNAL_TOKEN', 'mycasier-dev-internal-token-32chars'),
    'timeout_seconds' => (int) env('RUST_ENGINE_TIMEOUT', 15),
];
