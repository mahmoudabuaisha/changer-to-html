<?php

namespace Tests;

use Illuminate\Foundation\Testing\TestCase as BaseTestCase;
use Illuminate\Http\UploadedFile;
use Illuminate\Support\Facades\File;

abstract class TestCase extends BaseTestCase
{
    private string $scratch;

    protected function setUp(): void
    {
        parent::setUp();
        // Tests never touch the user's own documents.
        $this->scratch = sys_get_temp_dir().'/rebuilder-'.bin2hex(random_bytes(6));
        File::ensureDirectoryExists($this->scratch.'/framework/views');
        $this->app->useStoragePath($this->scratch);
        config(['documents.analyzer' => 'local', 'documents.claude.key' => null, 'view.compiled' => $this->scratch.'/framework/views']);
        $this->withServerVariables(['HTTP_HOST' => '127.0.0.1']);
    }

    /** A copy, because accepting an upload moves the file. */
    protected function upload(string $name, string $content): UploadedFile
    {
        file_put_contents($path = "{$this->scratch}/upload-".bin2hex(random_bytes(4)), $content);

        return new UploadedFile($path, $name, null, null, true);
    }

    protected function tearDown(): void
    {
        File::deleteDirectory($this->scratch);
        parent::tearDown();
    }
}
