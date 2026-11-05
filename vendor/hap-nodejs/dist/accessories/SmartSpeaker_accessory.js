import { Accessory, Characteristic, Service, uuid, } from '../index.js';
const speakerUUID = uuid.generate('hap-nodejs:accessories:smart-speaker');
const speaker = exports.accessory = new Accessory('SmartSpeaker', speakerUUID);
// @ts-expect-error: Core/BridgeCore API
speaker.username = '89:A8:E4:1E:95:EE';
// @ts-expect-error: Core/BridgeCore API
speaker.pincode = '676-54-344';
speaker.category = 26 /* Categories.SPEAKER */;
const service = new Service.SmartSpeaker('Smart Speaker', '');
let currentMediaState = Characteristic.CurrentMediaState.PAUSE;
let targetMediaState = Characteristic.TargetMediaState.PAUSE;
// ConfigureName is used to listen for Name changes inside the Home App.
// A device manufacturer would probably need to adjust the name of the device in the AirPlay 2 protocol (or something)
service.setCharacteristic(Characteristic.ConfiguredName, 'Smart Speaker');
service.setCharacteristic(Characteristic.Mute, false);
service.setCharacteristic(Characteristic.Volume, 100);
service.getCharacteristic(Characteristic.CurrentMediaState)
    .on("get" /* CharacteristicEventTypes.GET */, (callback) => {
    console.log(`Reading CurrentMediaState: ${currentMediaState}`);
    callback(undefined, currentMediaState);
})
    .updateValue(currentMediaState); // init value
service.getCharacteristic(Characteristic.TargetMediaState)
    .on("set" /* CharacteristicEventTypes.SET */, (value, callback) => {
    console.log(`Setting TargetMediaState to: ${value}`);
    targetMediaState = value;
    currentMediaState = targetMediaState;
    callback();
    service.setCharacteristic(Characteristic.CurrentMediaState, targetMediaState);
})
    .on("get" /* CharacteristicEventTypes.GET */, (callback) => {
    console.log(`Reading TargetMediaState: ${targetMediaState}`);
    callback(undefined, targetMediaState);
})
    .updateValue(targetMediaState);
service.getCharacteristic(Characteristic.ConfiguredName)
    .on("set" /* CharacteristicEventTypes.SET */, (value, callback) => {
    console.log(`Name was changed to: '${value}'`);
    callback();
});
speaker.addService(service);
//# sourceMappingURL=SmartSpeaker_accessory.js.map