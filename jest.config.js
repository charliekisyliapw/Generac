const { jestConfig } = require('@salesforce/sfdx-lwc-jest/config');

module.exports = {
    ...jestConfig,
    moduleNameMapper: {
        ...jestConfig.moduleNameMapper,
        '^lightning/select$': '<rootDir>/test/jest-mocks/lightning/select'
    },
    modulePathIgnorePatterns: ['<rootDir>/.localdevserver']
};
