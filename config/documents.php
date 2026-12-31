<?php

return [
    // auto: Claude when a key is present, otherwise local OCR only.
    'analyzer' => env('ANALYZER', 'auto'),
    'claude' => [
        'key' => env('ANTHROPIC_API_KEY'),
        'model' => env('CLAUDE_MODEL', 'claude-opus-5-6'),
        'effort' => env('CLAUDE_EFFORT', 'medium'),
        'base_url' => env('CLAUDE_BASE_URL', 'https://api.anthropic.com'),
        // USD per million tokens, used only for the cost shown to the user.
        'input_price' => (float) env('CLAUDE_INPUT_PRICE', 4),
        'output_price' => (float) env('CLAUDE_OUTPUT_PRICE', 20),
    ],
    'python' => env('PYTHON_BIN', base_path(PHP_OS_FAMILY === 'Windows' ? 'worker/.venv/Scripts/python.exe' : 'worker/.venv/bin/python')),
    'node' => env('NODE_BIN', 'node'),
    // Pages of one document that are worked on at the same time.
    'parallel' => max(1, (int) env('DOCUMENTS_PARALLEL', 3)),
    'max_upload_kb' => 40 * 1024,
];
