module.exports = {
  "parser": "babel-eslint",
  "extends": "airbnb-base",
  "env": {
    "node": true,
    "mocha": true,
    "commonjs": true
  },
  "parserOptions": {
    "ecmaVersion": 6,
    "sourceType": "module"
  },
  "settings": {
    "import/resolver": {
      "exports": {}
    }
  },
  "rules": {
    "no-unused-expressions": 0,
    "no-underscore-dangle": 0,
    "no-param-reassign": 0,
    "import/prefer-default-export": 0,
    "max-len": 0,
    "object-curly-newline": 0,
    "arrow-body-style": 0,
    "arrow-parens": 0,
    "no-confusing-arrow": 0,
    "no-nested-ternary": 0,
    "no-shadow": 0,
    "prefer-destructuring": 0,
    "no-return-assign": 0,
    "no-use-before-define": 0,
    "implicit-arrow-linebreak": 0,
    "operator-linebreak": 0,
    "function-paren-newline": 0,
    "import/no-extraneous-dependencies": [
      "error",
      {
        "devDependencies": [
          "test/**"
        ]
      }
    ]
  }
};
