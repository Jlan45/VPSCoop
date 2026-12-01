package store

// DataStore abstracts persistence operations so VPSCoop can run against either
// a local SQLite database (*Store) or a remote VPSCoop server (*RemoteStore).
type DataStore interface {
	Close() error
	IsRemote() bool

	ListHosts() ([]Host, error)
	GetHostWithSecrets(id string) (HostWithSecrets, error)
	GetHostWithEndpoint(id, endpointID string) (HostWithSecrets, error)
	CreateHost(in HostInput) (Host, error)
	UpdateHost(id string, in HostInput) (Host, error)
	DeleteHost(id string) error
	TouchLastConnected(id string)

	ListKeys() ([]SSHKey, error)
	GetKeyWithSecret(id string) (SSHKeyWithSecret, error)
	CreateKey(name, algorithm, publicKey, privateKey, passphrase, fingerprint, comment string) (SSHKey, error)
	UpdateKey(id, name, algorithm, publicKey, privateKey, passphrase, fingerprint, comment string) (SSHKey, error)
	DeleteKey(id string) error
	SetHostKeyAuth(hostID, keyID string) error

	ListInvoices(hostID string) ([]Invoice, error)
	GetInvoice(id string) (Invoice, error)
	ReadInvoiceBytes(id, dataDir string) (Invoice, []byte, error)
	CreateInvoice(inv Invoice) (Invoice, error)
	DeleteInvoice(id string) (Invoice, error)

	GetSetting(key string) (string, error)
	SetSetting(key, val string) error
	UpsertHostEndpoint(hostID string, ep HostEndpoint) (Host, error)

	WriteMasterMeta(salt, verifier string) error
	UpdateHostSpecs(id, specs string) error
	UpdateHostRegion(id, region string) error
	MergeHostTags(id string, newTags []string) ([]string, error)
	GetMeta(key string) (string, error)
	SetMeta(key, val string) error
}
