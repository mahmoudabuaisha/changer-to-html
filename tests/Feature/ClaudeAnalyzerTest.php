<?php

namespace Tests\Feature;

use App\Documents\Analysis;
use App\Documents\ClaudeAnalyzer;
use App\Documents\DocumentAnalyzer;
use App\Documents\LocalAnalyzer;
use App\Documents\PipelineException;
use App\Models\Document;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\File;
use Symfony\Component\Process\Process;
use Tests\TestCase;

/** Request shape and failure handling only, against a local stand-in server. */
class ClaudeAnalyzerTest extends TestCase
{
    use RefreshDatabase;

    private const LAYOUT = ['segments' => [['id' => 's1'], ['id' => 's2']], 'sheets' => ['sheet-1.png']];

    private Process $server;

    private string $dir;

    protected function setUp(): void
    {
        parent::setUp();
        $this->dir = storage_path('claude');
        File::ensureDirectoryExists($this->dir);
        copy(base_path('samples/images/invoice-en.png'), "{$this->dir}/page.png");
        copy(base_path('samples/images/invoice-en.png'), "{$this->dir}/sheet-1.png");
        $port = random_int(20000, 40000);
        $this->server = new Process([PHP_BINARY, '-S', "127.0.0.1:$port", base_path('tests/fixtures/fake_claude.php')], env: ['FAKE_DIR' => $this->dir]);
        $this->server->start();
        $this->server->waitUntil(fn (string $type, string $out): bool => str_contains($out, 'started'));
        config(['documents.claude.key' => 'test-key', 'documents.claude.base_url' => "http://127.0.0.1:$port"]);
    }

    protected function tearDown(): void
    {
        $this->server->stop(0);
        parent::tearDown();
    }

    private function read(string $mode = 'ok'): Analysis
    {
        file_put_contents("{$this->dir}/mode", $mode);

        return $this->app->make(ClaudeAnalyzer::class)->analyze(self::LAYOUT, $this->dir);
    }

    public function test_request_and_reply(): void
    {
        $a = $this->read();
        $sent = json_decode((string) file_get_contents("{$this->dir}/request.json"), true);

        $this->assertStringStartsWith('/v1/messages', $sent['path']);
        $this->assertSame('Bearer test-key', $sent['key']);
        $this->assertSame(config('documents.claude.model'), $sent['body']['model']);
        $this->assertTrue($sent['body']['stream']);
        $this->assertSame('json_schema', $sent['body']['output_config']['format']['type']);
        $this->assertSame(['image', 'image', 'text'], array_column($sent['body']['messages'][0]['content'], 'type'));
        $this->assertSame('image/png', $sent['body']['messages'][0]['content'][0]['source']['media_type']);
        [$w, $h] = getimagesize("{$this->dir}/vision.png");
        $this->assertLessThanOrEqual(4784, ceil($w / 28) * ceil($h / 28));

        $this->assertSame('رقم 5', $a->lines['s1']['text']);
        $this->assertNull($a->lines['s2']['text'], 'a region Claude skipped is unreadable, not invented');
        $this->assertArrayNotHasKey('s99', $a->lines);
        $this->assertSame([1000, 50], [$a->inputTokens, $a->outputTokens]);
    }

    public function test_comparison_sends_both_pages_and_the_text(): void
    {
        $c = $this->app->make(ClaudeAnalyzer::class)->compare("{$this->dir}/page.png", "{$this->dir}/sheet-1.png", ['s1' => 'رقم 5']);
        $content = json_decode((string) file_get_contents("{$this->dir}/request.json"), true)['body']['messages'][0]['content'];
        $this->assertSame(['image', 'image', 'text'], array_column($content, 'type'));
        $this->assertStringContainsString('s1: رقم 5', $content[2]['text']);
        $this->assertSame([['line' => 's1', 'note' => 'الرقم مختلف', 'corrected' => 'رقم 6'], ['line' => null, 'note' => 'ختم ناقص', 'corrected' => null]], $c->differences);
        $this->assertSame(1000, $c->inputTokens);
    }

    public function test_proofreading_keeps_only_remarks_about_words_on_the_page(): void
    {
        config(['documents.analyzer' => 'claude']);
        $word = fn (string $id, string $text, string $kind): array => ['id' => $id, 'text' => $text, 'kind' => $kind];
        $model = ['pages' => [['elements' => [['body' => ['lines' => [
            ['tokens' => [$word('tk_1', 'فاتوره', 'word'), $word('tk_2', '435.00', 'money')]],
            ['tokens' => [$word('tk_3', '12.00', 'money')]],
        ]]], ['type' => 'line']]]]];
        $doc = Document::create(['title' => 'x', 'file_hash' => 'h', 'analyzer' => 'claude', 'extension' => 'png', 'status' => 'ready', 'model' => json_encode($model)]);

        $this->postJson("/api/documents/{$doc->id}/proofread")->assertOk()
            ->assertExactJson(['notes' => [['tokenId' => 'tk_1', 'text' => 'فاتوره', 'suggestion' => 'فاتورة', 'note' => 'تاء مربوطة', 'kind' => 'spelling']], 'cost_micro_usd' => $doc->fresh()->cost_micro_usd]);
        $this->assertGreaterThan(0, $doc->fresh()->cost_micro_usd);
        $sent = json_decode((string) file_get_contents("{$this->dir}/request.json"), true)['body'];
        $this->assertSame('l1: فاتوره 435.00', $sent['messages'][0]['content'][0]['text'], 'only text is sent, and only lines with words');

        file_put_contents("{$this->dir}/mode", '401');
        $this->postJson("/api/documents/{$doc->id}/proofread")->assertStatus(502)->assertJsonPath('message', 'api_key_rejected');
        $doc->update(['analyzer' => 'local']);
        $this->postJson("/api/documents/{$doc->id}/proofread")->assertStatus(409)->assertJsonPath('message', 'needs_key');
    }

    public function test_a_command_becomes_operations_on_known_items(): void
    {
        config(['documents.analyzer' => 'claude']);
        $model = ['pages' => [['elements' => [
            ['type' => 'table', 'id' => 'el_t', 'columns' => [['id' => 'col_1', 'role' => 'line_unit_price']], 'rows' => [['id' => 'row_1']]],
            ['type' => 'cell', 'id' => 'el_1', 'tableId' => 'el_t', 'rowId' => 'row_1', 'columnId' => 'col_1', 'body' => ['lines' => [['tokens' => [['id' => 'tk_2', 'text' => '435.00', 'kind' => 'money']]]]]],
        ]]]];
        $doc = Document::create(['title' => 'x', 'file_hash' => 'h', 'analyzer' => 'claude', 'extension' => 'png', 'status' => 'ready', 'revision' => 3, 'model' => json_encode($model)]);
        $body = ['text' => 'زد الأسعار 5% وأضف خصم 10%', 'today' => '2026-12-30', 'revision' => 3];
        $ask = function (string $mode) use ($doc, $body) {
            file_put_contents("{$this->dir}/mode", $mode);

            return $this->postJson("/api/documents/{$doc->id}/command", $body);
        };

        $ask('ok')->assertOk()->assertJsonPath('operations', [['op' => 'multiply', 'tokens' => ['tk_2'], 'factor' => '1.05'], ['op' => 'discount', 'percent' => '10']]);
        $this->assertGreaterThan(0, $doc->fresh()->cost_micro_usd);
        $content = json_decode((string) file_get_contents("{$this->dir}/request.json"), true)['body']['messages'][0]['content'];
        $this->assertStringContainsString('page=1 table=el_t row=row_1 column=line_unit_price [tk_2] 435.00', $content[0]['text']);
        $this->assertStringContainsString("<request>\nزد الأسعار 5% وأضف خصم 10%\n</request>", $content[1]['text'], 'the request stands apart from the document');
        $this->assertSame(json_encode($model), $doc->fresh()->model, 'nothing changes before the user applies it');

        $ask('question')->assertOk()->assertJson(['status' => 'question', 'message' => 'أي سطر؟', 'operations' => []]);
        $ask('stranger')->assertStatus(502)->assertJsonPath('message', 'command_unclear');
        config(['documents.analyzer' => 'local']);
        $ask('ok')->assertStatus(409)->assertJsonPath('message', 'needs_key');
    }

    public function test_failures_have_clear_codes(): void
    {
        foreach (['401' => 'api_key_rejected', 'refusal' => 'api_refused', 'cut' => 'api_incomplete'] as $mode => $code) {
            try {
                $this->read((string) $mode);
                $this->fail("$mode should fail");
            } catch (PipelineException $e) {
                $this->assertSame($code, $e->getMessage());
            }
        }
    }

    public function test_a_missing_key_never_falls_back_to_other_credentials(): void
    {
        config(['documents.claude.key' => null]);
        $this->expectExceptionMessage('api_key_rejected');
        try {
            $this->read();
        } finally {
            $this->assertFileDoesNotExist("{$this->dir}/request.json");
        }
    }

    public function test_choice_of_analyzer(): void
    {
        config(['documents.analyzer' => 'auto']);
        $this->assertInstanceOf(ClaudeAnalyzer::class, $this->app->make(DocumentAnalyzer::class));
        config(['documents.claude.key' => '']);
        $this->assertInstanceOf(LocalAnalyzer::class, $this->app->make(DocumentAnalyzer::class));
    }
}
