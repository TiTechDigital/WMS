-- The shipping method the buyer chose (a shop's "Standard", "DHL Express", ...). Waves can be built per carrier from it.
ALTER TABLE orders ADD COLUMN carrier text NOT NULL DEFAULT '' CHECK (char_length(carrier) <= 60);
