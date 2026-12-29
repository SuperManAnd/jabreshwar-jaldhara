// The version people see in Settings. sw.js has the same number; a test checks that they match.
export const VERSION = '1.2';

// The shared register (README: "Switch on the shared register"). None of these three is a secret: the database's rules
// decide who may read or write. While one is empty the app works on one device and hides everything about sharing.
export const GOOGLE_CLIENT_ID = '464077195720-bchkt3qdub4tdubrop9qrnk594ocb808.apps.googleusercontent.com';
export const FIREBASE_KEY = 'AIzaSyBBj1V1K9iqF-x8X771WTtxJeqqTcgB8r4';
export const FIREBASE_DB = 'https://jabreshwar-jaldhara-default-rtdb.asia-southeast1.firebasedatabase.app'; // https://….firebasedatabase.app, without a slash at the end
