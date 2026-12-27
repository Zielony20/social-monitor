import 'package:social_monitor_generated_api/social_monitor_generated_api.dart'
    as generated;

import '../../application/contracts/ai_providers_catalog.dart';

final class GeneratedAiProvidersApiClient implements AiProvidersCatalog {
  GeneratedAiProvidersApiClient({required generated.GeneratedApiRuntime runtime})
    : _runtime = runtime;

  factory GeneratedAiProvidersApiClient.fromRuntime(Object runtime) {
    if (runtime is! generated.GeneratedApiRuntime) {
      throw ArgumentError.value(
        runtime,
        'runtime',
        'Expected GeneratedApiRuntime from packages/generated_api',
      );
    }
    return GeneratedAiProvidersApiClient(runtime: runtime);
  }

  static final String _endpoint = '/${['settings', 'ai-providers'].join('/')}';
  final generated.GeneratedApiRuntime _runtime;

  @override
  Future<AiProvidersStatus> loadStatus() async {
    return AiProvidersStatus.fromMap(await _runtime.getJsonMap(_endpoint));
  }

  @override
  Future<AiProvidersStatus> saveKey({
    required String provider,
    required String model,
    required String baseUrl,
    String? apiKey,
  }) async {
    return AiProvidersStatus.fromMap(
      await _runtime.putJsonMap(_endpoint, {
        'provider': provider,
        'model': model,
        'baseUrl': baseUrl,
        if (apiKey != null && apiKey.isNotEmpty) 'apiKey': apiKey,
      }),
    );
  }

  @override
  Future<AiProviderTestResult> testProvider({
    required String provider,
    required String model,
    required String baseUrl,
    String? apiKey,
  }) async {
    return AiProviderTestResult.fromMap(
      await _runtime.postJsonMap('$_endpoint/test', {
        'provider': provider,
        'model': model,
        'baseUrl': baseUrl,
        if (apiKey != null && apiKey.isNotEmpty) 'apiKey': apiKey,
      }),
    );
  }
}
