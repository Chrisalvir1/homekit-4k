import { readFile, writeFile, cp, mkdir, rm, lstat, realpath, readdir } from 'node:fs/promises';
import { basename, dirname, extname, join } from 'node:path';
import { createRequire, isBuiltin } from 'node:module';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

const root = new URL('../vendor/hap-nodejs/', import.meta.url);
const overlayRoot = new URL('../vendor/hap-nodejs-overlay/', import.meta.url);
const packageRoot = fileURLToPath(root);
const overlayPackageRoot = fileURLToPath(overlayRoot);
const manifest = JSON.parse(await readFile(new URL('package.json', root), 'utf8'));

function formatDiagnostics(result) {
  const errors = (result.diagnostics ?? []).filter(item => item.category === ts.DiagnosticCategory.Error);
  if (errors.length) throw new Error(ts.formatDiagnostics(errors, {
    getCurrentDirectory: () => process.cwd(),
    getCanonicalFileName: value => value,
    getNewLine: () => '\n',
  }));
}

function withJsExtensions(source) {
  const add = specifier => {
    if (!specifier.startsWith('.')) return specifier;
    if (extname(specifier)) return specifier;
    if (specifier.endsWith('/datastream') || specifier.endsWith('/definitions')) return `${specifier}/index.js`;
    return `${specifier}.js`;
  };
  return source
    .replace(/(from\s+["'])(\.\.?\/[^"']+)(["'])/gu, (_m, a, s, b) => `${a}${add(s)}${b}`)
    .replace(/(import\s+["'])(\.\.?\/[^"']+)(["'])/gu, (_m, a, s, b) => `${a}${add(s)}${b}`)
    .replace(/(export\s+\*\s+from\s+["'])(\.\.?\/[^"']+)(["'])/gu, (_m, a, s, b) => `${a}${add(s)}${b}`);
}

async function transpile(sourcePath, outputPath, moduleKind) {
  let source = await readFile(sourcePath, 'utf8');
  const compatCjs = moduleKind === ts.ModuleKind.CommonJS && outputPath.includes('/.compat-cjs/');
  if (moduleKind === ts.ModuleKind.ES2022) source = withJsExtensions(source);
  if (compatCjs) {
    // Test-only CJS mirrors run inside node:vm and cannot evaluate import.meta.
    // Keep getVersion() semantically equivalent by resolving from __filename.
    source = source.replaceAll('import.meta.url', "'file://' + __filename");
  }
  const result = ts.transpileModule(source, {
    fileName: basename(sourcePath),
    reportDiagnostics: true,
    compilerOptions: {
      target: ts.ScriptTarget.ES2022,
      module: moduleKind,
      esModuleInterop: true,
      importHelpers: moduleKind === ts.ModuleKind.CommonJS && !compatCjs,
      sourceMap: true,
      inlineSources: true,
    },
  });
  formatDiagnostics(result);
  await mkdir(dirname(outputPath), { recursive: true });
  await writeFile(outputPath, result.outputText);
  if (result.sourceMapText) await writeFile(`${outputPath}.map`, result.sourceMapText);
}

async function appendOnce(path, marker, addition) {
  const source = await readFile(path, 'utf8');
  if (!source.includes(marker)) await writeFile(path, `${source.replace(/\s*$/u, '')}\n${addition}\n`);
}

async function prepareLegacy223() {
  const sourcePath = new URL('src/lib/util/hapCrypto.ts', root);
  await transpile(fileURLToPath(sourcePath), fileURLToPath(new URL('dist/lib/util/hapCrypto.js', root)), ts.ModuleKind.CommonJS);
  const typesPath = new URL('dist/lib/util/hapCrypto.d.ts', root);
  const types = await readFile(typesPath, 'utf8');
  const declarations = `
export type HapCryptoProviderName = "NATIVE" | "PORTABLE" | "UNAVAILABLE";
export interface HapCryptoProvider { readonly name: "NATIVE" | "PORTABLE"; seal(key: Buffer, nonce: Buffer, aad: Buffer | null, plaintext: Buffer): EncryptedData; open(key: Buffer, nonce: Buffer, aad: Buffer | null, ciphertext: Buffer, authTag: Buffer): Buffer; }
export declare class NativeChaCha20Poly1305Provider implements HapCryptoProvider { readonly name: "NATIVE"; seal(key: Buffer, nonce: Buffer, aad: Buffer | null, plaintext: Buffer): EncryptedData; open(key: Buffer, nonce: Buffer, aad: Buffer | null, ciphertext: Buffer, authTag: Buffer): Buffer; }
export declare class PortableChaCha20Poly1305Provider implements HapCryptoProvider { readonly name: "PORTABLE"; seal(key: Buffer, nonce: Buffer, aad: Buffer | null, plaintext: Buffer): EncryptedData; open(key: Buffer, nonce: Buffer, aad: Buffer | null, ciphertext: Buffer, authTag: Buffer): Buffer; }
export declare function getCryptoProviderName(): HapCryptoProviderName;
export declare function layerEncryptWithProvider(data: Buffer, encryption: HAPEncryption, provider: HapCryptoProvider): Buffer;
export declare function layerDecryptWithProvider(packet: Buffer, encryption: HAPEncryption, provider: HapCryptoProvider): Buffer;
`;
  if (!types.includes('getCryptoProviderName')) await writeFile(typesPath, `${types}\n${declarations}`);
}

const secureSources = [
  'lib/Accessory.ts',
  'lib/model/AccessoryInfo.ts',
  'lib/model/ControllerStorage.ts',
  'lib/model/HAPFileStorage.ts',
  'lib/camera/CMAFEncryption.ts',
  'lib/camera/CMAFIngest.ts',
  'lib/camera/CMAFTracks.ts',
  'lib/camera/HDSSnapshotTransport.ts',
  'lib/camera/RecordingManagement.ts',
  'lib/camera/SecureVideoCredentials.ts',
  'lib/camera/SecureVideoTypes.ts',
  'lib/controller/SecureVideoController.ts',
  'lib/definitions/SecureVideoCharacteristicDefinitions.ts',
  'lib/definitions/SecureVideoServiceDefinitions.ts',
  'lib/util/hapCrypto.ts',
];

const secureTypes = [
  'lib/camera/CMAFEncryption.d.ts',
  'lib/camera/CMAFIngest.d.ts',
  'lib/camera/CMAFTracks.d.ts',
  'lib/camera/HDSSnapshotTransport.d.ts',
  'lib/camera/SecureVideoCredentials.d.ts',
  'lib/camera/SecureVideoTypes.d.ts',
  'lib/controller/SecureVideoController.d.ts',
];

function declarationModule(source, kind) {
  const names = [...source.matchAll(/export class\s+([A-Za-z0-9_]+)/gu)].map(match => match[1]);
  const base = kind === 'characteristic' ? 'Characteristic' : 'Service';
  const importPath = kind === 'characteristic' ? '../Characteristic.js' : '../Service.js';
  const ctor = kind === 'characteristic' ? 'constructor();' : 'constructor(displayName?: string, subtype?: string);';
  return `import { ${base} } from "${importPath}";\n${names.map(name =>
    `export declare class ${name} extends ${base} { static readonly UUID: string; ${ctor} }`).join('\n')}\n`;
}


async function addStaticDefinitionTypes(path, className, names, definitionsModule) {
  let source = await readFile(path, 'utf8');
  const importLine = `import type { ${names.join(', ')} } from "${definitionsModule}";\n`;
  if (!source.includes(definitionsModule)) source = importLine + source;
  const classMarker = `export declare class ${className} extends EventEmitter {`;
  if (!source.includes(classMarker)) throw new Error(`Cannot locate ${className} declaration in ${path}`);
  const staticBlock = names.map(name => `    static ${name}: typeof ${name};`).join('\n');
  if (!source.includes(`static ${names[0]}: typeof ${names[0]};`)) {
    source = source.replace(classMarker, `${classMarker}\n${staticBlock}`);
  }
  await writeFile(path, source);
}

async function emitCommonJsTestMirror(sourceRoot, destinationRoot) {
  await rm(destinationRoot, { recursive: true, force: true });
  await mkdir(destinationRoot, { recursive: true });
  await writeFile(join(destinationRoot, 'package.json'), '{"type":"commonjs"}\n');

  async function visit(sourceDir, destinationDir) {
    await mkdir(destinationDir, { recursive: true });
    for (const entry of await readdir(sourceDir, { withFileTypes: true })) {
      const sourcePath = join(sourceDir, entry.name);
      const destinationPath = join(destinationDir, entry.name);
      if (entry.isDirectory()) {
        await visit(sourcePath, destinationPath);
        continue;
      }
      if (!entry.isFile() || !entry.name.endsWith('.js')) continue;
      let source = await readFile(sourcePath, 'utf8');
      source = source.replaceAll('import.meta.url', "'file://' + __filename");
      const result = ts.transpileModule(source, {
        fileName: entry.name,
        reportDiagnostics: true,
        compilerOptions: {
          allowJs: true,
          checkJs: false,
          target: ts.ScriptTarget.ES2022,
          module: ts.ModuleKind.CommonJS,
          esModuleInterop: true,
          importHelpers: false,
          sourceMap: false,
        },
      });
      formatDiagnostics(result);
      await writeFile(destinationPath, result.outputText);
    }
  }

  await visit(sourceRoot, destinationRoot);
}

async function prepare230() {
  if (manifest.type !== 'module') throw new Error('HAP 2.3.0 compatibility runtime must be an ES module');
  for (const entry of secureSources) {
    const sourcePath = join(overlayPackageRoot, 'src', entry);
    const outputPath = join(packageRoot, 'dist', entry.replace(/\.ts$/u, '.js'));
    await transpile(sourcePath, outputPath, ts.ModuleKind.ES2022);
  }

  // The full CommonJS test mirror is generated after pnpm's installed file:
  // dependency has been synchronized, so its external dependencies resolve
  // through the same virtual store as the real runtime.

  for (const entry of secureTypes) {
    const sourcePath = join(overlayPackageRoot, 'types', entry);
    const outputPath = join(packageRoot, 'dist', entry);
    let source = withJsExtensions(await readFile(sourcePath, 'utf8'));
    source = source.replace(/\/\/# sourceMappingURL=.*$/gmu, '');
    await mkdir(dirname(outputPath), { recursive: true });
    await writeFile(outputPath, source);
  }

  const charSource = await readFile(join(overlayPackageRoot, 'src/lib/definitions/SecureVideoCharacteristicDefinitions.ts'), 'utf8');
  const serviceSource = await readFile(join(overlayPackageRoot, 'src/lib/definitions/SecureVideoServiceDefinitions.ts'), 'utf8');
  const charNames = [...charSource.matchAll(/export class\s+([A-Za-z0-9_]+)/gu)].map(match => match[1]);
  const serviceNames = [...serviceSource.matchAll(/export class\s+([A-Za-z0-9_]+)/gu)].map(match => match[1]);
  await writeFile(join(packageRoot, 'dist/lib/definitions/SecureVideoCharacteristicDefinitions.d.ts'), declarationModule(charSource, 'characteristic'));
  await writeFile(join(packageRoot, 'dist/lib/definitions/SecureVideoServiceDefinitions.d.ts'), declarationModule(serviceSource, 'service'));
  await addStaticDefinitionTypes(
    join(packageRoot, 'dist/lib/Characteristic.d.ts'),
    'Characteristic',
    charNames,
    './definitions/SecureVideoCharacteristicDefinitions.js',
  );
  await addStaticDefinitionTypes(
    join(packageRoot, 'dist/lib/Service.d.ts'),
    'Service',
    serviceNames,
    './definitions/SecureVideoServiceDefinitions.js',
  );

  await appendOnce(join(packageRoot, 'dist/lib/definitions/index.js'), 'SecureVideoCharacteristicDefinitions.js',
    "export * from './SecureVideoCharacteristicDefinitions.js'\nexport * from './SecureVideoServiceDefinitions.js'");
  await appendOnce(join(packageRoot, 'dist/lib/definitions/index.d.ts'), 'SecureVideoCharacteristicDefinitions.js',
    "export * from './SecureVideoCharacteristicDefinitions.js';\nexport * from './SecureVideoServiceDefinitions.js';");
  await appendOnce(join(packageRoot, 'dist/lib/camera/index.js'), 'SecureVideoTypes.js',
    "export * from './CMAFIngest.js'\nexport * from './HDSSnapshotTransport.js'\nexport * from './SecureVideoCredentials.js'\nexport * from './SecureVideoTypes.js'");
  await appendOnce(join(packageRoot, 'dist/lib/camera/index.js'), 'CMAFEncryption.js',
    "export * from './CMAFEncryption.js'\nexport * from './CMAFTracks.js'");
  await appendOnce(join(packageRoot, 'dist/lib/camera/index.d.ts'), 'SecureVideoTypes.js',
    "export * from './CMAFIngest.js';\nexport * from './HDSSnapshotTransport.js';\nexport * from './SecureVideoCredentials.js';\nexport * from './SecureVideoTypes.js';");
  await appendOnce(join(packageRoot, 'dist/lib/camera/index.d.ts'), 'CMAFEncryption.js',
    "export * from './CMAFEncryption.js';\nexport * from './CMAFTracks.js';");
  await appendOnce(join(packageRoot, 'dist/lib/controller/index.js'), 'SecureVideoController.js',
    "export * from './SecureVideoController.js'");
  await appendOnce(join(packageRoot, 'dist/lib/controller/index.d.ts'), 'SecureVideoController.js',
    "export * from './SecureVideoController.js';");

  const controllerStorageTypesPath = join(packageRoot, 'dist/lib/model/ControllerStorage.d.ts');
  let controllerStorageTypes = await readFile(controllerStorageTypesPath, 'utf8');
  if (!controllerStorageTypes.includes('cancelPendingSave(): void')) {
    const classMarker = 'export declare class ControllerStorage {';
    if (!controllerStorageTypes.includes(classMarker)) throw new Error('Cannot locate ControllerStorage declaration');
    controllerStorageTypes = controllerStorageTypes.replace(classMarker, `${classMarker}\n    cancelPendingSave(): void;`);
    await writeFile(controllerStorageTypesPath, controllerStorageTypes);
  }

  const cryptoTypesPath = join(packageRoot, 'dist/lib/util/hapCrypto.d.ts');
  const cryptoTypes = await readFile(cryptoTypesPath, 'utf8');
  if (!cryptoTypes.includes('HapCryptoProviderName')) {
    await writeFile(cryptoTypesPath, `${cryptoTypes.replace(/\s*$/u, '')}
export type HapCryptoProviderName = 'NATIVE' | 'PORTABLE' | 'UNAVAILABLE';
export interface HapCryptoProvider { readonly name: 'NATIVE' | 'PORTABLE'; seal(key: Buffer, nonce: Buffer, aad: Buffer | null, plaintext: Buffer): EncryptedData; open(key: Buffer, nonce: Buffer, aad: Buffer | null, ciphertext: Buffer, authTag: Buffer): Buffer; }
export declare class NativeChaCha20Poly1305Provider implements HapCryptoProvider { readonly name: 'NATIVE'; seal(key: Buffer, nonce: Buffer, aad: Buffer | null, plaintext: Buffer): EncryptedData; open(key: Buffer, nonce: Buffer, aad: Buffer | null, ciphertext: Buffer, authTag: Buffer): Buffer; }
export declare class PortableChaCha20Poly1305Provider implements HapCryptoProvider { readonly name: 'PORTABLE'; seal(key: Buffer, nonce: Buffer, aad: Buffer | null, plaintext: Buffer): EncryptedData; open(key: Buffer, nonce: Buffer, aad: Buffer | null, ciphertext: Buffer, authTag: Buffer): Buffer; }
export declare function getCryptoProviderName(): HapCryptoProviderName;
export declare function layerEncryptWithProvider(data: Buffer, encryption: HAPEncryption, provider: HapCryptoProvider): Buffer;
export declare function layerDecryptWithProvider(packet: Buffer, encryption: HAPEncryption, provider: HapCryptoProvider): Buffer;
`);
  }

  const hapText = await readFile(join(packageRoot, 'dist/hap.js'), 'utf8');
  if (!hapText.includes('./lib/definitions/index.js')) throw new Error('Unexpected HAP 2.3.0 entry layout');
  const controllerText = await readFile(join(packageRoot, 'dist/lib/controller/index.js'), 'utf8');
  if (!controllerText.includes('SecureVideoController.js')) throw new Error('SecureVideoController export is missing');
}

const secure240Sources = [
  'lib/camera/CMAFEncryption.ts',
  'lib/camera/CMAFIngest.ts',
  'lib/camera/CMAFTracks.ts',
  'lib/camera/HDSSnapshotTransport.ts',
  'lib/camera/SecureVideoCredentials.ts',
  'lib/camera/SecureVideoTypes.ts',
  'lib/controller/SecureVideoController.ts',
  'lib/util/hapCrypto.ts',
];

async function patchOnce(path, target, replacement, label) {
  const source = await readFile(path, 'utf8');
  if (source.includes(replacement)) return;
  if (!source.includes(target)) throw new Error(`Cannot locate patch target for ${label} in ${path}`);
  await writeFile(path, source.replace(target, replacement));
}

async function patchRecordingCompletion(path) {
  const source = await readFile(path, 'utf8');
  const start = source.indexOf('class CameraRecordingStream extends EventEmitter {');
  const end = source.indexOf('class CameraSnapshotStream', start);
  if (start < 0 || end < 0) throw new Error('Missing native recording stream in HAP 2.4.0');
  let stream = source.slice(start, end);
  if (stream.includes('recordingTransportClosed')) return;
  const replace = (target, replacement) => {
    if (!stream.includes(target)) throw new Error(`Missing HDS completion patch target: ${target}`);
    stream = stream.replace(target, replacement);
  };
  replace(`    connection;
    delegate;`, `    static nextAttemptId = 0;
    attemptId = ++CameraRecordingStream.nextAttemptId;
    initSent = false;
    mediaFragmentsSent = 0;
    eosSent = false;
    connection;
    delegate;`);
  replace('this.handleClosed();', "this.handleClosed(undefined, 'open-response-failed');");
  replace('handleRecordingStreamRequest(this.streamId, signal)', 'handleRecordingStreamRequest(this.streamId, signal, this.attemptId)');
  replace(`                    if (!this.connection.sendEvent(Protocols.DATA_SEND, Topics.DATA, event)) {
                        await this.drained(signal);
                    }`, `                    const writable = this.connection.sendEvent(Protocols.DATA_SEND, Topics.DATA, event);
                    if (offset >= fragment.length) {
                        if (initialization) this.initSent = true;
                        else if (fragment.length) this.mediaFragmentsSent++;
                        this.eosSent ||= event.endOfStream === true;
                    }
                    if (!writable) await this.drained(signal);`);
  replace('this.close(closeReason);', "this.close(closeReason, 'recording-error');");
  replace('        this.handleClosed(() => this.delegate.acknowledgeStream?.(this.streamId));', `        if (!this.eosSent || endOfStream !== true) return;
        this.handleClosed(() => this.delegate.acknowledgeStream?.(this.streamId, this.attemptId), 'hub-ack');`);
  replace(`            ? () => this.delegate.closeRecordingStream(this.streamId, reason)
            : () => admission.hubClosed(reason));`, `            ? () => this.delegate.closeRecordingStream(this.streamId, reason, this.attemptId)
            : () => admission.hubClosed(reason), 'hub-close', reason);`);
  replace('this.handleClosed(() => this.delegate.closeRecordingStream(this.streamId, undefined));',
    "this.handleClosed(() => this.delegate.closeRecordingStream(this.streamId, undefined, this.attemptId), 'socket-closed');");
  replace('    handleClosed(closure) {', "    handleClosed(closure, origin, reason) {");
  replace('        this.emit(CameraRecordingStreamEvents.CLOSED);', `        callDelegate(() => this.delegate.recordingTransportClosed?.({
            attemptId: this.attemptId, streamId: this.streamId, origin, reason: reason ?? 'none',
            initSent: this.initSent, mediaFragmentsSent: this.mediaFragmentsSent, eosSent: this.eosSent,
        }), 'HDS recording transport diagnostic', this.report);
        this.emit(CameraRecordingStreamEvents.CLOSED);`);
  replace('    close(reason) {', "    close(reason, origin = 'local-close') {");
  replace('this.handleClosed(() => this.delegate.closeRecordingStream(this.streamId, reason));',
    'this.handleClosed(() => this.delegate.closeRecordingStream(this.streamId, reason, this.attemptId), origin, reason);');
  replace(`            this.close(HDSProtocolSpecificErrorReason.CANCELLED);
        }, CLOSE_WAIT);`, `            this.close(HDSProtocolSpecificErrorReason.CANCELLED, this.eosSent ? 'ack-timeout' : 'incomplete-stream-timeout');
        }, this.eosSent ? 30000 : CLOSE_WAIT);`);
  replace(`            this.close(HDSProtocolSpecificErrorReason.CANCELLED);
        }, CLOSE_WAIT);`, `            this.close(HDSProtocolSpecificErrorReason.CANCELLED, 'backpressure-timeout');
        }, CLOSE_WAIT);`);
  await writeFile(path, source.slice(0, start) + stream + source.slice(end));
}

async function prepare240() {
  if (manifest.type !== 'module') throw new Error('HAP 2.4.0 compatibility runtime must be an ES module');

  // Transpile only overlay modules that are absent from upstream 2.4.0 (plus hapCrypto native/portable provider).
  // All 27/27 Secure Video characteristics and 8/8 services already ship natively in 2.4.0 with identical UUIDs.
  for (const entry of secure240Sources) {
    const sourcePath = join(overlayPackageRoot, 'src', entry);
    const outputPath = join(packageRoot, 'dist', entry.replace(/\.ts$/u, '.js'));
    await transpile(sourcePath, outputPath, ts.ModuleKind.ES2022);
  }

  for (const entry of secureTypes) {
    const sourcePath = join(overlayPackageRoot, 'types', entry);
    const outputPath = join(packageRoot, 'dist', entry);
    let source = withJsExtensions(await readFile(sourcePath, 'utf8'));
    source = source.replace(/\/\/# sourceMappingURL=.*$/gmu, '');
    await mkdir(dirname(outputPath), { recursive: true });
    await writeFile(outputPath, source);
  }

  // Alias Characteristic.CameraCapabilitiesConfiguration -> native 2.4.0 Characteristic.CameraCapabilitiesData (same UUID 00008011-...).
  await appendOnce(
    join(packageRoot, 'dist/lib/definitions/CharacteristicDefinitions.js'),
    'CameraCapabilitiesConfiguration',
    'export const CameraCapabilitiesConfiguration = CameraCapabilitiesData;\nCharacteristic.CameraCapabilitiesConfiguration = CameraCapabilitiesData;',
  );
  await appendOnce(
    join(packageRoot, 'dist/lib/definitions/CharacteristicDefinitions.d.ts'),
    'CameraCapabilitiesConfiguration',
    'export declare const CameraCapabilitiesConfiguration: typeof CameraCapabilitiesData;',
  );
  await addStaticDefinitionTypes(
    join(packageRoot, 'dist/lib/Characteristic.d.ts'),
    'Characteristic',
    ['CameraCapabilitiesConfiguration'],
    './definitions/CharacteristicDefinitions.js',
  );

  await appendOnce(join(packageRoot, 'dist/lib/camera/index.js'), 'SecureVideoTypes.js',
    "export * from './CMAFIngest.js'\nexport * from './HDSSnapshotTransport.js'\nexport * from './SecureVideoCredentials.js'\nexport * from './SecureVideoTypes.js'");
  await appendOnce(join(packageRoot, 'dist/lib/camera/index.js'), 'CMAFEncryption.js',
    "export * from './CMAFEncryption.js'\nexport * from './CMAFTracks.js'");
  await appendOnce(join(packageRoot, 'dist/lib/camera/index.d.ts'), 'SecureVideoTypes.js',
    "export * from './CMAFIngest.js';\nexport * from './HDSSnapshotTransport.js';\nexport * from './SecureVideoCredentials.js';\nexport * from './SecureVideoTypes.js';");
  await appendOnce(join(packageRoot, 'dist/lib/camera/index.d.ts'), 'CMAFEncryption.js',
    "export * from './CMAFEncryption.js';\nexport * from './CMAFTracks.js';");
  await appendOnce(join(packageRoot, 'dist/lib/controller/index.js'), 'SecureVideoController.js',
    "export * from './SecureVideoController.js'");
  await appendOnce(join(packageRoot, 'dist/lib/controller/index.d.ts'), 'SecureVideoController.js',
    "export * from './SecureVideoController.js';");

  // Keep RecordingManagement.serialize() backward-compatible with v2.3.1 state files and rollback.
  await patchOnce(
    join(packageRoot, 'dist/lib/camera/RecordingManagement.js'),
    `        return {\n            configurationHash: {\n                algorithm: 'sha256',\n                hash: this.computeConfigurationHash(supportedConfiguration, 'sha256'),\n            },\n            selectedConfiguration: this.selectedConfiguration?.base64,\n        };`,
    `        return {\n            configurationHash: {\n                algorithm: 'sha256',\n                hash: this.computeConfigurationHash(supportedConfiguration, 'sha256'),\n            },\n            selectedConfiguration: this.selectedConfiguration?.base64,\n            recordingActive: !!this.recordingManagementService.getCharacteristic(Characteristic.Active).value,\n            recordingAudioActive: !!this.recordingManagementService.getCharacteristic(Characteristic.RecordingAudioActive).value,\n            eventSnapshotsActive: !!this.operatingModeService.getCharacteristic(Characteristic.EventSnapshotsActive).value,\n            homeKitCameraActive: !!this.operatingModeService.getCharacteristic(Characteristic.HomeKitCameraActive).value,\n            periodicSnapshotsActive: !!this.operatingModeService.getCharacteristic(Characteristic.PeriodicSnapshotsActive).value,\n        };`,
    'RecordingManagement.serialize v2.3.1 compatibility',
  );

  await patchOnce(
    join(packageRoot, 'dist/lib/camera/RecordingManagement.js'),
    '        if (this.snapshot && target',
    `        if (this.openOverlaySnapshot && target === 'controller' && type === 'ipcamera.snapshot') {
            const route = this.routeOf(connection);
            if (!route) {
                this.refuseUnrouted(connection, id, streamId);
                return;
            }
            if (route.holds(streamId)) {
                connection.sendResponse(Protocols.DATA_SEND, Topics.OPEN, id, HDSStatus.PROTOCOL_SPECIFIC_ERROR, {
                    status: HDSProtocolSpecificErrorReason.BUSY,
                });
                return;
            }
            this.openOverlaySnapshot(connection, id, message, stream => route.add(stream));
            return;
        }
        if (this.snapshot && target`,
    'Dispatch overlay snapshots through the shared dataSend route',
  );

  await patchRecordingCompletion(join(packageRoot, 'dist/lib/camera/RecordingManagement.js'));

  const accessoryPath = join(packageRoot, 'dist/lib/Accessory.js');
  await patchOnce(accessoryPath, 'connection.enableEventNotifications(data.aid, data.iid);',
    `connection.enableEventNotifications(data.aid, data.iid,
                    characteristic.UUID === Characteristic.MotionDetected.UUID ? this.hk4kMotionEventDiagnostic : undefined);`,
    'Observe MotionDetected subscriptions');
  const eventedHttpPath = join(packageRoot, 'dist/lib/util/eventedhttp.js');
  await patchOnce(eventedHttpPath, 'export class HAPConnection extends EventEmitter {',
    `export class HAPConnection extends EventEmitter {
    static nextMotionConnectionId = 0;
    motionConnectionId;
    motionObservers;`, 'Allocate ephemeral motion connection IDs');
  await patchOnce(eventedHttpPath, `    enableEventNotifications(aid, iid) {
        this.registeredEvents.add(\`\${aid}.\${iid}\`);
    }
    disableEventNotifications(aid, iid) {
        this.registeredEvents.delete(\`\${aid}.\${iid}\`);
    }`, `    enableEventNotifications(aid, iid, observeMotion) {
        const event = \`\${aid}.\${iid}\`;
        this.registeredEvents.add(event);
        if (observeMotion) {
            this.motionConnectionId ??= ++HAPConnection.nextMotionConnectionId;
            this.motionObservers ??= new Map();
            this.motionObservers.set(event, observeMotion);
            this.reportMotionEvent(event, 'subscribed');
        }
    }
    disableEventNotifications(aid, iid) {
        const event = \`\${aid}.\${iid}\`;
        this.registeredEvents.delete(event);
        this.reportMotionEvent(event, 'unsubscribed');
        this.motionObservers?.delete(event);
    }
    reportMotionEvent(event, state, value) {
        const observer = this.motionObservers?.get(event);
        if (!observer) return;
        const [aid, iid] = event.split('.').map(Number);
        try {
            observer({ aid, iid, connectionId: this.motionConnectionId, state,
                ...(value === undefined ? {} : { active: Boolean(value) }) });
        } catch { /* Diagnostics must not affect HomeKit notifications. */ }
    }`, 'Trace MotionDetected registration');
  await patchOnce(eventedHttpPath, `        this.tcpSocket.write(this.encrypt(buffer), this.handleTCPSocketWriteFulfilled.bind(this));
    }
    enableEventNotifications`, `        this.tcpSocket.write(this.encrypt(buffer), this.handleTCPSocketWriteFulfilled.bind(this));
        if (this.motionObservers?.size) {
            for (const { aid, iid, value } of notification.characteristics) {
                this.reportMotionEvent(\`\${aid}.\${iid}\`, 'socket-write', value);
            }
        }
    }
    enableEventNotifications`, 'Trace MotionDetected socket writes');
  await patchOnce(eventedHttpPath, '        this.emit(HAPConnectionEvent.CLOSED); // sending final closed event',
    `        if (this.motionObservers) {
            for (const event of this.motionObservers.keys()) this.reportMotionEvent(event, 'connection-closed');
            this.motionObservers.clear();
        }
        this.emit(HAPConnectionEvent.CLOSED); // sending final closed event`, 'Trace MotionDetected disconnects');

  // Preserve ControllerStorage.cancelPendingSave() on top of 2.4.0's batched microtask storage.
  await patchOnce(
    join(packageRoot, 'dist/lib/model/ControllerStorage.js'),
    '    retire() {',
    '    cancelPendingSave() {\n        if (this.parent) {\n            this.parent.cancelPendingSave();\n            return;\n        }\n        this.changed = false;\n    }\n    retire() {',
    'ControllerStorage.cancelPendingSave',
  );
  const controllerStorageTypesPath = join(packageRoot, 'dist/lib/model/ControllerStorage.d.ts');
  let controllerStorageTypes = await readFile(controllerStorageTypesPath, 'utf8');
  if (!controllerStorageTypes.includes('cancelPendingSave(): void')) {
    const classMarker = 'export declare class ControllerStorage {';
    if (!controllerStorageTypes.includes(classMarker)) throw new Error('Cannot locate ControllerStorage declaration');
    controllerStorageTypes = controllerStorageTypes.replace(classMarker, `${classMarker}\n    cancelPendingSave(): void;`);
    await writeFile(controllerStorageTypesPath, controllerStorageTypes);
  }

  // Cancel queued controller saves on Accessory.unpublish() while preserving all 2.4.0 unpublish logic.
  await patchOnce(
    join(packageRoot, 'dist/lib/Accessory.js'),
    '    async unpublish() {\n        this.unpublishCount++; // cancels a publish() which is still checking its advertiser',
    '    async unpublish() {\n        this.unpublishCount++; // cancels a publish() which is still checking its advertiser\n        this.controllerStorage.cancelPendingSave?.();',
    'Accessory.unpublish cancelPendingSave',
  );

  // Skip rewriting byte-identical records in HAPFileStorage.setItemSync (keeps 2.4.0 fsync + atomic rename + rollback).
  await patchOnce(
    join(packageRoot, 'dist/lib/model/HAPFileStorage.js'),
    '    setItemSync(key, value) {\n        HAPFileStorage.assertPlainKey(key);\n        const text = HAPFileStorage.serialize(key, value);',
    '    setItemSync(key, value) {\n        HAPFileStorage.assertPlainKey(key);\n        const text = HAPFileStorage.serialize(key, value);\n        try {\n            if (fs.readFileSync(path.join(this.dir, key), \'utf8\') === text) {\n                this.data.set(key, text);\n                this.saved.set(key, text);\n                return;\n            }\n        }\n        catch (error) {\n            if (error?.code !== \'ENOENT\') throw error;\n        }',
    'HAPFileStorage byte-identical skip',
  );

  const cryptoTypesPath = join(packageRoot, 'dist/lib/util/hapCrypto.d.ts');
  const cryptoTypes = await readFile(cryptoTypesPath, 'utf8');
  if (!cryptoTypes.includes('HapCryptoProviderName')) {
    await writeFile(cryptoTypesPath, `${cryptoTypes.replace(/\s*$/u, '')}
export type HapCryptoProviderName = 'NATIVE' | 'PORTABLE' | 'UNAVAILABLE';
export interface HapCryptoProvider { readonly name: 'NATIVE' | 'PORTABLE'; seal(key: Buffer, nonce: Buffer, aad: Buffer | null, plaintext: Buffer): EncryptedData; open(key: Buffer, nonce: Buffer, aad: Buffer | null, ciphertext: Buffer, authTag: Buffer): Buffer; }
export declare class NativeChaCha20Poly1305Provider implements HapCryptoProvider { readonly name: 'NATIVE'; seal(key: Buffer, nonce: Buffer, aad: Buffer | null, plaintext: Buffer): EncryptedData; open(key: Buffer, nonce: Buffer, aad: Buffer | null, ciphertext: Buffer, authTag: Buffer): Buffer; }
export declare class PortableChaCha20Poly1305Provider implements HapCryptoProvider { readonly name: 'PORTABLE'; seal(key: Buffer, nonce: Buffer, aad: Buffer | null, plaintext: Buffer): EncryptedData; open(key: Buffer, nonce: Buffer, aad: Buffer | null, ciphertext: Buffer, authTag: Buffer): Buffer; }
export declare function getCryptoProviderName(): HapCryptoProviderName;
export declare function layerEncryptWithProvider(data: Buffer, encryption: HAPEncryption, provider: HapCryptoProvider): Buffer;
export declare function layerDecryptWithProvider(packet: Buffer, encryption: HAPEncryption, provider: HapCryptoProvider): Buffer;
`);
  }

  const hapText = await readFile(join(packageRoot, 'dist/hap.js'), 'utf8');
  if (!hapText.includes('./lib/definitions/index.js')) throw new Error('Unexpected HAP 2.4.0 entry layout');
  const controllerText = await readFile(join(packageRoot, 'dist/lib/controller/index.js'), 'utf8');
  if (!controllerText.includes('SecureVideoController.js')) throw new Error('SecureVideoController export is missing');
}

if (/^2\.4\.\d+-homekit4k\./u.test(manifest.version)) await prepare240();
else if (/^2\.3\.\d+-homekit4k\./u.test(manifest.version)) await prepare230();
else if (manifest.version.startsWith('2.2.3-homekit4k.')) await prepareLegacy223();
else throw new Error(`Unsupported vendored HAP version ${manifest.version}`);

const IGNORED_BUNDLE_ASSET_DIRS = new Set([
  'node_modules',
  'test',
  'tests',
  '__tests__',
  'docs',
  'doc',
  'coverage',
  'example',
  'examples',
  '.github',
]);

const IGNORED_BUNDLE_ASSET_FILES = new Set([
  'README.md',
  'readme.md',
  'CHANGELOG.md',
  'changelog.md',
  'HISTORY.md',
  'SECURITY.md',
  'Makefile',
  'tsconfig.json',
  'tsconfig.build.json',
  'xml2js.bc.js',
  'source-map.debug.js',
  'source-map.min.js',
]);

function shouldCopyBundleAsset(sourcePath) {
  const name = basename(sourcePath);
  // Skip iCloud conflict duplicates (e.g. "Accessory 2.js") and non-runtime dev/doc artifacts.
  if (/ \d+(?:\.[^.]+)*$/.test(name)) return false;
  if (IGNORED_BUNDLE_ASSET_DIRS.has(name)) return false;
  if (IGNORED_BUNDLE_ASSET_FILES.has(name)) return false;
  if (
    name.startsWith('.eslint')
    || name.startsWith('.prettier')
    || name === '.npmignore'
    || name === '.editorconfig'
  ) {
    return false;
  }
  const lower = name.toLowerCase();
  if (
    lower.endsWith('.map')
    || lower.endsWith('.d.ts')
    || lower.endsWith('.d.mts')
    || lower.endsWith('.d.cts')
    || lower.endsWith('.ts')
    || lower.endsWith('.mts')
    || lower.endsWith('.cts')
    || lower.endsWith('.md')
    || lower.endsWith('.markdown')
    || lower.endsWith('.tsbuildinfo')
  ) {
    return false;
  }
  return true;
}

const bundlePackageRoot = fileURLToPath(new URL('../.bundle-assets/hap-nodejs/', import.meta.url));
await rm(bundlePackageRoot, { recursive: true, force: true });
await mkdir(bundlePackageRoot, { recursive: true });
for (const file of ['package.json', 'LICENSE']) await cp(join(packageRoot, file), join(bundlePackageRoot, file));
const bundleDistRoot = join(packageRoot, 'dist');
await cp(bundleDistRoot, join(bundlePackageRoot, 'dist'), {
  recursive: true,
  filter: candidate => candidate === bundleDistRoot || shouldCopyBundleAsset(candidate),
});

const installedHapLink = fileURLToPath(new URL('../node_modules/@homebridge/hap-nodejs/', import.meta.url));
const installedHapRoot = await realpath(installedHapLink);
try {
  if (!(await lstat(installedHapRoot)).isDirectory()) throw new Error('not a directory');
} catch {
  throw new Error('Pinned HAP runtime is missing; run pnpm install before bundling.');
}

// pnpm materializes file: dependencies before this build runs. For the 2.3.0
// migration the Secure Video ESM overlay is generated after install, so keep
// the installed package used by TypeScript/runtime checks byte-aligned with the
// generated vendor runtime. This is build-output synchronization only; no HAP
// storage, accessory identity or Camera.UI state is touched.
if (/^2\.[34]\.\d+-homekit4k\./u.test(manifest.version)) {
  await rm(join(installedHapRoot, 'dist'), { recursive: true, force: true });
  await cp(join(packageRoot, 'dist'), join(installedHapRoot, 'dist'), { recursive: true });
  await emitCommonJsTestMirror(join(installedHapRoot, 'dist'), join(installedHapRoot, '.compat-cjs'));
}

const copied = new Set();
async function copyDependencies(sourceRoot, destinationRoot) {
  const sourceManifest = JSON.parse(await readFile(join(sourceRoot, 'package.json'), 'utf8'));
  const dependencyNames = Object.keys({ ...sourceManifest.dependencies, ...sourceManifest.optionalDependencies });
  const resolver = createRequire(join(sourceRoot, 'package.json'));
  for (const name of dependencyNames) {
    if (name.startsWith('@types/') || isBuiltin(name)) continue;
    let dependencyEntry;
    try {
      dependencyEntry = resolver.resolve(name);
    } catch (error) {
      if (sourceManifest.optionalDependencies?.[name]) continue;
      throw new Error(`Cannot resolve bundled HAP dependency ${name} from ${sourceManifest.name}: ${error.message}`);
    }
    let dependencySource = dirname(dependencyEntry);
    for (;;) {
      try {
        const dependencyManifest = JSON.parse(await readFile(join(dependencySource, 'package.json'), 'utf8'));
        if (dependencyManifest.name === name) break;
      } catch {}
      const parent = dirname(dependencySource);
      if (parent === dependencySource) throw new Error(`Cannot find package root for ${name}`);
      dependencySource = parent;
    }
    dependencySource = await realpath(dependencySource);
    const dependencyDestination = join(destinationRoot, 'node_modules', ...name.split('/'));
    const identity = `${dependencySource}\u0000${dependencyDestination}`;
    if (copied.has(identity)) continue;
    copied.add(identity);
    await cp(dependencySource, dependencyDestination, {
      recursive: true,
      dereference: true,
      preserveTimestamps: true,
      filter: candidate => candidate === dependencySource || shouldCopyBundleAsset(candidate),
    });
    await copyDependencies(dependencySource, dependencyDestination);
  }
}
await copyDependencies(installedHapRoot, bundlePackageRoot);
console.log('Prepared pinned HAP compatibility runtime:', JSON.stringify({
  upstream: /^2\.[34]\.\d+-/u.test(manifest.version) ? `homebridge/HAP-NodeJS@${manifest.version.split('-')[0]} + HomeKit4K Secure Video overlay` : 'seydx/HAP-NodeJS@f844d293d62d843d7c7d5e9363bb606fd841ee00',
  runtimePackage: manifest.version,
}));
