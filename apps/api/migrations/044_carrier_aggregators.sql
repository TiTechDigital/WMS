-- EasyPost and Sendcloud: one account that reaches many carriers.
ALTER TABLE carrier_accounts DROP CONSTRAINT carrier_accounts_kind_check;
ALTER TABLE carrier_accounts ADD CONSTRAINT carrier_accounts_kind_check CHECK (kind IN ('gls','brt','dhl','ups','fedex','easypost','sendcloud','custom'));
