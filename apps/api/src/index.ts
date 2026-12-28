import { createRemoteJWKSet } from 'jose';
import { createApp } from './app';
import { connectToNeon } from './database';

export default createApp(createRemoteJWKSet(new URL('https://www.googleapis.com/oauth2/v3/certs')), connectToNeon);
