import type { Icon, ICredentialType, INodeProperties } from 'n8n-workflow';

/**
 * OAuth2 credential for Dictamind.
 *
 * Dictamind uses OAuth 2.1 with PKCE and dynamic client registration (RFC 7591).
 * The generic `oAuth2Api` credential of n8n already implements that flow when
 * `useDynamicClientRegistration` is true: n8n reads the protected resource metadata
 * of `serverUrl`, finds the authorization server, registers itself as a client and
 * stores the negotiated client ID and endpoints. Both fields are hidden, so the user
 * only clicks "Connect" and fills in nothing.
 */
export class DictamindOAuth2Api implements ICredentialType {
	name = 'dictamindOAuth2Api';

	extends = ['oAuth2Api'];

	displayName = 'Dictamind OAuth2 API';

	icon: Icon = { light: 'file:../icons/dictamind.svg', dark: 'file:../icons/dictamind.dark.svg' };

	documentationUrl = 'https://github.com/Devilmaydante/n8n-nodes-dictamind#credentials';

	properties: INodeProperties[] = [
		{
			displayName: 'Use Dynamic Client Registration',
			name: 'useDynamicClientRegistration',
			type: 'hidden',
			default: true,
		},
		{
			displayName: 'Server URL',
			name: 'serverUrl',
			type: 'hidden',
			default: 'https://mcp.dictamind.fr',
		},
		{
			displayName: 'Scope',
			name: 'scope',
			type: 'hidden',
			default: '',
		},
	];
}
