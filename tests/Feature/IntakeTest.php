<?php

namespace Tests\Feature;

use App\Models\Document;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\Process;
use Tests\TestCase;

class IntakeTest extends TestCase
{
    use RefreshDatabase;

    public function test_type_is_decided_by_content_not_extension(): void
    {
        $this->post('/api/documents', ['file' => $this->upload('invoice.png', '<script>alert(1)</script>')], ['Accept' => 'application/json'])
            ->assertStatus(422)->assertJsonPath('errors.file.0', 'unsupported_file');
        $this->assertSame(0, Document::count());
    }

    public function test_a_damaged_image_fails_clearly_and_can_be_retried(): void
    {
        $png = substr((string) file_get_contents(base_path('samples/images/invoice-en.png')), 0, 4000);
        $id = $this->post('/api/documents', ['file' => $this->upload('broken.png', $png)])->assertCreated()->json('id');
        $this->getJson("/api/documents/$id")->assertJson(['status' => 'failed', 'step' => 'opening', 'error' => 'unreadable_image']);
        $this->postJson("/api/documents/$id/retry")->assertOk();
        $this->postJson('/api/documents/999/retry')->assertNotFound();
    }

    public function test_heic_from_a_phone_is_accepted(): void
    {
        $file = storage_path('phone.heic');
        Process::run([config('documents.python'), '-c', 'import sys;from PIL import Image;import pillow_heif;pillow_heif.register_heif_opener();Image.open(sys.argv[1]).convert("RGB").save(sys.argv[2],quality=85)', base_path('samples/images/invoice-en.png'), $file])->throw();
        $id = $this->post('/api/documents', ['file' => $this->upload('phone.jpg', (string) file_get_contents($file))])->assertCreated()->json('id');
        $this->getJson("/api/documents/$id")->assertJson(['status' => 'ready']);
        $this->assertSame('heic', Document::find($id)->extension);
    }

    public function test_other_hosts_are_refused(): void
    {
        $this->get('http://evil.example/api/documents')->assertForbidden();
        $this->get('http://127.0.0.1/api/documents')->assertOk()->assertHeader('Content-Security-Policy');
    }

    public function test_an_invalid_model_is_not_saved(): void
    {
        $model = json_decode((string) file_get_contents(base_path('docs/schema/example.json')), true);
        $doc = Document::create(['title' => 'x', 'file_hash' => str_repeat('a', 64), 'extension' => 'png', 'analyzer' => 'local', 'status' => 'ready', 'revision' => $model['revision'], 'model' => json_encode($model)]);
        $this->putJson("/api/documents/{$doc->id}", ['pages' => []])->assertStatus(422);
        $this->putJson("/api/documents/{$doc->id}", $model + ['script' => 'x'])->assertStatus(422);
        $this->putJson("/api/documents/{$doc->id}", $model)->assertOk();
    }
}
