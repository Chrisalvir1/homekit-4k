import { Accessory, Characteristic, Service, uuid } from '../index.js';
const UUID = uuid.generate('hap-nodejs:accessories:wifi-satellite');
export const accessory = new Accessory('Wi-Fi Satellite', UUID);
// @ts-expect-error: Core/BridgeCore API
accessory.username = 'FA:3C:ED:5A:1A:A2';
// @ts-expect-error: Core/BridgeCore API
accessory.pincode = '031-45-154';
accessory.category = 33 /* Categories.ROUTER */;
accessory.on("identify" /* AccessoryEventTypes.IDENTIFY */, (paired, callback) => {
    console.log('Identify the \'%s\'', accessory.displayName);
    callback();
});
const satellite = accessory.addService(Service.WiFiSatellite);
satellite.getCharacteristic(Characteristic.WiFiSatelliteStatus)
    .updateValue(Characteristic.WiFiSatelliteStatus.CONNECTED);
//# sourceMappingURL=Wi-FiSatellite_accessory.js.map