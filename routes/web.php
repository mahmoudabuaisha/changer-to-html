<?php

use App\Http\Controllers\DocumentController;
use Illuminate\Support\Facades\Route;

Route::prefix('api/documents')->controller(DocumentController::class)->whereNumber('document')->group(function () {
    Route::get('/', 'index');
    Route::post('/', 'store');
    Route::get('{document}', 'show');
    Route::put('{document}', 'update');
    Route::post('{document}/retry', 'retry');
    Route::get('{document}/image', 'image');
    Route::get('{document}/pdf', 'pdf');
    Route::get('{document}/assets/{hash}', 'asset')->where('hash', '[0-9a-f]{64}');
});

Route::view('/{path?}', 'app')->where('path', '(documents/\d+)?');
