<?php

namespace Tests\Feature;

use App\Documents\Templates;
use App\Jobs\ConvertDocument;
use App\Models\Document;
use App\Models\Template;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\Queue;
use Tests\TestCase;

/** Versions, reading a file again, and templates. */
class ProductivityTest extends TestCase
{
    use RefreshDatabase;

    /** @return array<string, mixed> */
    private function convert(): array
    {
        $id = $this->post('/api/documents', ['file' => $this->upload('invoice-en.png', (string) file_get_contents(base_path('samples/images/invoice-en.png')))])->assertCreated()->json('id');

        return $this->getJson("/api/documents/$id")->assertJsonPath('status', 'ready')->json();
    }

    /**
     * @param  array<string, mixed>  $model
     * @return array<string, mixed>
     */
    private function withFirstWord(array $model, string $text): array
    {
        foreach ($model['pages'][0]['elements'] as &$e) {
            if (isset($e['body'])) {
                $e['body']['lines'][0]['tokens'][0]['text'] = $text;
                break;
            }
        }

        return $model;
    }

    private function firstWord(int $id): string
    {
        $model = $this->getJson("/api/documents/$id")->json('model');

        return collect($model['pages'][0]['elements'])->first(fn (array $e): bool => isset($e['body']))['body']['lines'][0]['tokens'][0]['text'];
    }

    public function test_versions_and_reading_again(): void
    {
        ['id' => $id, 'model' => $model] = $this->convert();
        $was = $this->firstWord($id);
        $url = "/api/documents/$id";

        // The first edit keeps the document as it was converted. Edits soon after do not add versions.
        $this->putJson($url, $this->withFirstWord($model, 'One'))->assertJson(['revision' => 2, 'changes' => 1]);
        $this->putJson($url, ['revision' => 2] + $this->withFirstWord($model, 'Two'))->assertJson(['revision' => 3]);
        $this->assertSame(['converted'], array_column($this->getJson("$url/versions")->json(), 'reason'));
        $this->postJson("$url/versions")->assertCreated();
        $this->travel(6)->minutes();
        $this->putJson($url, ['revision' => 3] + $this->withFirstWord($model, 'Three'))->assertJson(['revision' => 4]);
        $this->travel(6)->minutes();
        $this->putJson($url, ['revision' => 4] + $this->withFirstWord($model, 'Four'))->assertJson(['revision' => 5]);
        $versions = $this->getJson("$url/versions")->json();
        $this->assertSame([[4, 'auto'], [3, 'manual'], [1, 'converted']], array_map(fn (array $v): array => [$v['revision'], $v['reason']], $versions));

        // Restoring is a new revision, and the version it replaced can be restored as well.
        $first = "$url/versions/{$versions[2]['id']}";
        $this->assertSame($model['pages'], $this->getJson($first)->json('pages'));
        $this->postJson("$first/restore", ['revision' => 4])->assertStatus(409);
        $this->postJson("$first/restore", ['revision' => 5])->assertOk()->assertJson(['revision' => 6]);
        $this->assertSame($was, $this->firstWord($id));
        $this->assertDatabaseHas('document_changes', ['revision' => 6, 'old_value' => 'Four', 'new_value' => $was]);
        $this->assertSame([5, 'restore'], array_values(collect($this->getJson("$url/versions")->json(0))->only(['revision', 'reason'])->all()));

        // Reading again starts from the original file and goes on from the same history.
        $this->putJson($url, ['revision' => 6] + $this->withFirstWord($model, 'Five'))->assertOk();
        $this->postJson("$url/reconvert", ['revision' => 6])->assertStatus(409);
        $this->postJson("$url/reconvert", ['revision' => 7])->assertStatus(202);
        $this->getJson($url)->assertJson(['status' => 'ready', 'revision' => 8, 'error' => null]);
        $this->assertSame($was, $this->firstWord($id));
        $kept = collect($this->getJson("$url/versions")->json())->firstWhere('revision', 7);
        $this->postJson("$url/versions/{$kept['id']}/restore", ['revision' => 8])->assertOk();
        $this->assertSame('Five', $this->firstWord($id));
        $this->get("$url/pages/1/clean")->assertOk();
        $this->get("$url/export?format=pdf")->assertOk();

        // A failure leaves the document as it was.
        rename($original = Document::find($id)->originalPath(), "$original.away");
        $this->postJson("$url/reconvert", ['revision' => 9])->assertStatus(202);
        $this->getJson($url)->assertJson(['status' => 'ready', 'revision' => 9]);
        $this->assertNotNull(Document::find($id)->error);
        $this->assertSame('Five', $this->firstWord($id));
        $this->get("$url/pages/1/clean")->assertOk();
    }

    public function test_a_version_belongs_to_its_document(): void
    {
        Queue::fake([ConvertDocument::class]);
        [$a, $b] = array_map(fn (string $h) => Document::create(['title' => 'x', 'file_hash' => $h, 'analyzer' => 'local', 'extension' => 'png', 'status' => 'ready', 'revision' => 1, 'model' => '{}']), ['a', 'b']);
        $version = $this->postJson("/api/documents/{$a->id}/versions")->json('0.id');
        $this->getJson("/api/documents/{$b->id}/versions/$version")->assertNotFound();
    }

    public function test_template_from_document_to_document(): void
    {
        ['id' => $id, 'model' => $model] = $this->convert();
        $field = ['key' => 'invoice_number', 'kind' => 'invoice_number', 'label' => 'Number', 'start' => 'next', 'value' => ''];
        $body = ['title' => 'Monthly', 'document_id' => $id, 'model' => $model, 'items' => null, 'next_number' => 'INV-0099', 'fields' => [$field]];

        $this->postJson('/api/templates', ['model' => ['pages' => []]] + $body)->assertStatus(422);
        $this->postJson('/api/templates', ['fields' => [['start' => 'magic'] + $field]] + $body)->assertStatus(422);
        $template = $this->postJson('/api/templates', $body)->assertCreated()->json('id');
        $url = "/api/templates/$template";
        $stored = $this->getJson($url)->assertJson(['title' => 'Monthly', 'next_number' => 'INV-0099', 'fields' => [$field]])->json('model');

        $new = $this->postJson("$url/documents", ['title' => 'Monthly INV-0099', 'number' => 'INV-0099', 'model' => $this->withFirstWord($stored, 'April')])->assertCreated()->json('id');
        $this->assertSame('INV-0100', Template::find($template)->next_number);
        $this->assertSame('April', $this->firstWord($new));
        $doc = $this->getJson("/api/documents/$new")->assertJson(['status' => 'ready', 'revision' => 1, 'from_template' => true])->json('model');
        $this->assertSame("doc_$new", $doc['id']);
        $this->assertNotSame($doc['convertedContentHash'], $doc['contentHash'], 'a signature on the original does not approve this one');
        $this->get("/api/documents/$new/pages/1/clean")->assertOk();
        $this->get("/api/documents/$new/export?format=pdf")->assertOk();
        $this->putJson("/api/documents/$new", $doc)->assertOk();
        $this->postJson("/api/documents/$new/reconvert", ['revision' => 2])->assertStatus(409)->assertJsonPath('message', 'made_from_template');

        // Documents outlive their template.
        $this->deleteJson($url)->assertNoContent();
        $this->getJson("/api/documents/$new")->assertOk()->assertJson(['from_template' => true]);
        $this->assertDirectoryDoesNotExist(storage_path("app/private/templates/$template"));
    }

    public function test_numbers_count_on_as_in_the_browser(): void
    {
        $this->assertSame(['INV-2026-0148', '100', 'A-٠١٠', '8/B', null], array_map(Templates::following(...), ['INV-2026-0147', '99', 'A-٠٠٩', '7/B', 'none']));
    }
}
