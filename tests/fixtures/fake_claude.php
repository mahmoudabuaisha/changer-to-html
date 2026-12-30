<?php

/** A local stand-in that checks what the app sends. It proves nothing about how well Claude reads. */
$mode = (string) @file_get_contents(getenv('FAKE_DIR').'/mode');
file_put_contents(getenv('FAKE_DIR').'/request.json', json_encode(['path' => $_SERVER['REQUEST_URI'], 'key' => $_SERVER['HTTP_AUTHORIZATION'] ?? null, 'body' => json_decode((string) file_get_contents('php://input'), true)]));
if ($mode === '401') {
    http_response_code(401);
    header('Content-Type: application/json');
    exit('{"type":"error","error":{"type":"authentication_error","message":"x"}}');
}
$text = json_encode(['document_kind' => 'invoice', 'currency' => 'ILS', 'lines' => [['id' => 's1', 'text' => 'رقم 5', 'role' => 'invoice_number', 'alternatives' => []], ['id' => 's99', 'text' => 'not asked for', 'role' => 'other', 'alternatives' => []]]], JSON_UNESCAPED_UNICODE);
if (isset(json_decode((string) file_get_contents('php://input'), true)['output_config']['format']['schema']['properties']['differences'])) {
    $text = json_encode(['differences' => [['line' => 's1', 'note' => 'الرقم مختلف', 'corrected_text' => 'رقم 6'], ['line' => null, 'note' => 'ختم ناقص', 'corrected_text' => null]]], JSON_UNESCAPED_UNICODE);
}
if (isset(json_decode((string) file_get_contents('php://input'), true)['output_config']['format']['schema']['properties']['notes'])) {
    $text = json_encode(['notes' => [
        ['line' => 'l1', 'word' => 'فاتوره', 'suggestion' => 'فاتورة', 'note' => 'تاء مربوطة', 'kind' => 'spelling'],
        ['line' => 'l1', 'word' => 'غائبة', 'suggestion' => 'x', 'note' => 'not on the page', 'kind' => 'spelling'],
        ['line' => 'l1', 'word' => '435.00', 'suggestion' => '445.00', 'note' => 'numbers are not its business', 'kind' => 'spelling'],
        ['line' => 'l77', 'word' => 'فاتوره', 'suggestion' => 'x', 'note' => 'no such line', 'kind' => 'spelling'],
    ]], JSON_UNESCAPED_UNICODE);
}
if (isset(json_decode((string) file_get_contents('php://input'), true)['output_config']['format']['schema']['properties']['operations'])) {
    $op = fn (array $o): array => $o + ['tokens' => [], 'target' => null, 'value' => null, 'text' => null, 'quantity' => null, 'price' => null];
    $text = json_encode($mode === 'question'
        ? ['status' => 'question', 'message' => 'أي سطر؟', 'operations' => []]
        : ['status' => 'operations', 'message' => '', 'operations' => [$op(['op' => 'multiply', 'tokens' => [$mode === 'stranger' ? 'tk_99' : 'tk_2'], 'value' => '1.05']), $op(['op' => 'discount_percent', 'value' => '10'])]], JSON_UNESCAPED_UNICODE);
}
$stop = $mode === 'refusal' ? 'refusal' : ($mode === 'cut' ? 'max_tokens' : 'end_turn');
header('Content-Type: text/event-stream');
foreach ([
    ['type' => 'message_start', 'message' => ['id' => 'msg_1', 'type' => 'message', 'role' => 'assistant', 'model' => 'x', 'content' => [], 'stop_reason' => null, 'stop_sequence' => null, 'usage' => ['input_tokens' => 1000, 'output_tokens' => 1]]],
    ['type' => 'content_block_start', 'index' => 0, 'content_block' => ['type' => 'text', 'text' => '']],
    ['type' => 'content_block_delta', 'index' => 0, 'delta' => ['type' => 'text_delta', 'text' => $text]],
    ['type' => 'content_block_stop', 'index' => 0],
    ['type' => 'message_delta', 'delta' => ['stop_reason' => $stop, 'stop_sequence' => null], 'usage' => ['output_tokens' => 50]],
    ['type' => 'message_stop'],
] as $e) {
    echo "event: {$e['type']}\ndata: ".json_encode($e, JSON_UNESCAPED_UNICODE)."\n\n";
}
