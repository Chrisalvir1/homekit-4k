import { Accessory, Service, uuid } from '../index.js';
const UUID = uuid.generate('hap-nodejs:accessories:wifi-router');
export const accessory = new Accessory('Wi-Fi Router', UUID);
// @ts-expect-error: Core/BridgeCore API
accessory.username = 'FA:3C:ED:D2:1A:A2';
// @ts-expect-error: Core/BridgeCore API
accessory.pincode = '031-45-154';
accessory.category = 33 /* Categories.ROUTER */;
accessory.on("identify" /* AccessoryEventTypes.IDENTIFY */, (paired, callback) => {
    console.log('Identify the \'%s\'', accessory.displayName);
    callback();
});
accessory.addService(Service.WiFiRouter);
//# sourceMappingURL=Wi-FiRouter_accessory.js.map