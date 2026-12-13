CREATE TABLE IF NOT EXISTS users (
    id SERIAL PRIMARY KEY,
    username VARCHAR(50) UNIQUE NOT NULL,
    password_hash VARCHAR(255) NOT NULL,
    email VARCHAR(255),
    role VARCHAR(20) NOT NULL DEFAULT 'user',
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

ALTER TABLE users ADD COLUMN IF NOT EXISTS email VARCHAR(255);
ALTER TABLE users ADD COLUMN IF NOT EXISTS full_name VARCHAR(120);
ALTER TABLE users ADD COLUMN IF NOT EXISTS phone VARCHAR(40);

CREATE UNIQUE INDEX IF NOT EXISTS users_email_unique
    ON users (LOWER(email))
    WHERE email IS NOT NULL;

CREATE TABLE IF NOT EXISTS password_reset_tokens (
    id SERIAL PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    token_hash VARCHAR(64) NOT NULL UNIQUE,
    expires_at TIMESTAMP NOT NULL,
    used_at TIMESTAMP,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS password_reset_tokens_user_id_idx
    ON password_reset_tokens (user_id);

CREATE TABLE IF NOT EXISTS buildings (
    id SERIAL PRIMARY KEY,
    name VARCHAR(100) NOT NULL,
    address VARCHAR(255),
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

ALTER TABLE buildings
    ADD COLUMN IF NOT EXISTS postal_code VARCHAR(20),
    ADD COLUMN IF NOT EXISTS management_contact VARCHAR(255),
    ADD COLUMN IF NOT EXISTS shared_facilities TEXT[] NOT NULL DEFAULT '{}',
    ADD COLUMN IF NOT EXISTS notes TEXT,
    ADD COLUMN IF NOT EXISTS total_flats INTEGER CHECK (total_flats >= 0),
    ADD COLUMN IF NOT EXISTS total_parking_spaces INTEGER CHECK (total_parking_spaces >= 0),
    ADD COLUMN IF NOT EXISTS total_storage_units INTEGER CHECK (total_storage_units >= 0);

UPDATE buildings SET shared_facilities = '{}' WHERE shared_facilities IS NULL;

CREATE TABLE IF NOT EXISTS apartments (
    id SERIAL PRIMARY KEY,
    building_id INTEGER NOT NULL REFERENCES buildings(id) ON DELETE CASCADE,
    unit_label VARCHAR(20) NOT NULL,
    owner_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
    size_sqm NUMERIC(8,2) NOT NULL,
    floor VARCHAR(50),
    bedrooms INTEGER,
    bathrooms NUMERIC(3,1),
    outdoor_space VARCHAR(20) CHECK (outdoor_space IS NULL OR outdoor_space IN ('none', 'balcony', 'terrace')),
    parking_space VARCHAR(50),
    storage_unit VARCHAR(50),
    roof_access VARCHAR(20) NOT NULL DEFAULT 'none' CHECK (roof_access IN ('none', 'shared', 'private')),
    notes TEXT,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    UNIQUE (building_id, unit_label)
);

ALTER TABLE apartments ADD COLUMN IF NOT EXISTS floor VARCHAR(50);
ALTER TABLE apartments ADD COLUMN IF NOT EXISTS bedrooms INTEGER;
ALTER TABLE apartments ADD COLUMN IF NOT EXISTS bathrooms NUMERIC(3,1);
ALTER TABLE apartments ADD COLUMN IF NOT EXISTS outdoor_space VARCHAR(20);
ALTER TABLE apartments ADD COLUMN IF NOT EXISTS parking_space VARCHAR(50);
ALTER TABLE apartments ADD COLUMN IF NOT EXISTS storage_unit VARCHAR(50);
ALTER TABLE apartments ADD COLUMN IF NOT EXISTS roof_access VARCHAR(20);
ALTER TABLE apartments ADD COLUMN IF NOT EXISTS notes TEXT;

UPDATE apartments SET roof_access = 'none' WHERE roof_access IS NULL;
UPDATE apartments SET outdoor_space = 'none' WHERE outdoor_space IS NULL;

CREATE TABLE IF NOT EXISTS expense_categories (
    id SERIAL PRIMARY KEY,
    name VARCHAR(50) UNIQUE NOT NULL
);

INSERT INTO expense_categories (name) VALUES
    ('Electricity'),
    ('Water'),
    ('Cleaning'),
    ('Repairs'),
    ('General Maintenance'),
    ('Elevator'),
    ('Insurance'),
    ('Security'),
    ('Sinking Fund')
ON CONFLICT (name) DO NOTHING;

CREATE TABLE IF NOT EXISTS expenses (
    id SERIAL PRIMARY KEY,
    building_id INTEGER NOT NULL REFERENCES buildings(id) ON DELETE CASCADE,
    category_id INTEGER NOT NULL REFERENCES expense_categories(id),
    amount NUMERIC(10,2) NOT NULL,
    period DATE NOT NULL,
    description TEXT,
    created_by INTEGER REFERENCES users(id),
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS payments (
    id SERIAL PRIMARY KEY,
    apartment_id INTEGER NOT NULL REFERENCES apartments(id) ON DELETE CASCADE,
    period DATE NOT NULL,
    amount_due NUMERIC(10,2) NOT NULL,
    amount_paid NUMERIC(10,2) NOT NULL DEFAULT 0,
    status VARCHAR(20) NOT NULL DEFAULT 'unpaid' CHECK (status IN ('unpaid', 'partial', 'paid')),
    paid_at TIMESTAMP,
    recorded_by INTEGER REFERENCES users(id),
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    UNIQUE (apartment_id, period)
);

CREATE TABLE IF NOT EXISTS messages (
    id SERIAL PRIMARY KEY,
    building_id INTEGER NOT NULL REFERENCES buildings(id) ON DELETE CASCADE,
    user_id INTEGER NOT NULL REFERENCES users(id),
    content TEXT NOT NULL,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);
