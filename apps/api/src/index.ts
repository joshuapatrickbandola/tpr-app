import { createRemoteJWKSet } from 'jose';
import { createApp } from './app';

export default createApp(createRemoteJWKSet(new URL('https://www.googleapis.com/oauth2/v3/certs')));
